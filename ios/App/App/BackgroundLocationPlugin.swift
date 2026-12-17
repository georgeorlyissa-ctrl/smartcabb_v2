import Foundation
import UIKit
import CoreLocation
import Capacitor

/**
 * Géolocalisation chauffeur en arrière-plan (iOS).
 *
 * Utilise CLLocationManager avec :
 *  - allowsBackgroundLocationUpdates = true
 *  - pausesLocationUpdatesAutomatically = false
 *  - showsBackgroundLocationIndicator = true
 *
 * Les positions sont envoyées directement au backend (POST /drivers/:id/location)
 * avec le jeton Supabase du chauffeur, même quand la WebView est en arrière-plan.
 */
@objc(BackgroundLocationPlugin)
public class BackgroundLocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "BackgroundLocationPlugin"
    public let jsName = "BackgroundLocation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isRunning", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise)
    ]

    private let locationManager = CLLocationManager()
    private var driverId: String?
    private var accessToken: String?
    private var apiBaseUrl: String?
    private var minIntervalMs: Double = 5000
    private var minDistanceMeters: Double = 10
    private var lastSentAt: TimeInterval = 0
    private var lastSentLocation: CLLocation?
    private var didRequestAlways = false

    override public func load() {
        locationManager.delegate = self
        locationManager.desiredAccuracy = kCLLocationAccuracyBest
        locationManager.activityType = .automotiveNavigation
        locationManager.distanceFilter = 10
        locationManager.pausesLocationUpdatesAutomatically = false
        locationManager.allowsBackgroundLocationUpdates = true
        locationManager.showsBackgroundLocationIndicator = true
    }

    private func permissionString(_ status: CLAuthorizationStatus) -> String {
        switch status {
        case .authorizedAlways:
            return "granted"
        case .authorizedWhenInUse:
            return "when_in_use"
        case .denied, .restricted:
            return "denied"
        case .notDetermined:
            return "prompt"
        @unknown default:
            return "prompt"
        }
    }

    @objc func checkPermissions(_ call: CAPPluginCall) {
        let status = locationManager.authorizationStatus
        call.resolve([
            "location": permissionString(status),
            "background": status == .authorizedAlways ? "granted" : permissionString(status)
        ])
    }

    @objc func requestPermissions(_ call: CAPPluginCall) {
        let status = locationManager.authorizationStatus
        if status == .notDetermined {
            locationManager.requestWhenInUseAuthorization()
        } else if status == .authorizedWhenInUse {
            locationManager.requestAlwaysAuthorization()
        }
        call.resolve([
            "location": permissionString(status),
            "background": status == .authorizedAlways ? "granted" : permissionString(status)
        ])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard let driverId = call.getString("driverId"),
              let token = call.getString("accessToken"),
              let apiBaseUrl = call.getString("apiBaseUrl") else {
            call.reject("driverId, accessToken et apiBaseUrl requis")
            return
        }

        self.driverId = driverId
        self.accessToken = token
        self.apiBaseUrl = apiBaseUrl.hasSuffix("/") ? String(apiBaseUrl.dropLast()) : apiBaseUrl
        self.minIntervalMs = call.getDouble("minIntervalMs") ?? 5000
        self.minDistanceMeters = call.getDouble("minDistanceMeters") ?? 10
        self.lastSentAt = 0
        self.lastSentLocation = nil

        locationManager.distanceFilter = minDistanceMeters
        didRequestAlways = false

        DispatchQueue.main.async {
            self.locationManager.allowsBackgroundLocationUpdates = true
            self.locationManager.showsBackgroundLocationIndicator = true
            let status = self.locationManager.authorizationStatus
            if status == .notDetermined {
                self.locationManager.requestWhenInUseAuthorization()
            } else if status == .authorizedWhenInUse {
                self.didRequestAlways = true
                self.locationManager.requestAlwaysAuthorization()
            }
            if status == .authorizedAlways || status == .authorizedWhenInUse {
                self.locationManager.startUpdatingLocation()
            }
        }

        call.resolve(["started": true])
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.locationManager.stopUpdatingLocation()
        }
        driverId = nil
        accessToken = nil
        apiBaseUrl = nil
        lastSentLocation = nil
        call.resolve()
    }

    @objc func updateToken(_ call: CAPPluginCall) {
        guard let token = call.getString("accessToken") else {
            call.reject("accessToken requis")
            return
        }
        self.accessToken = token
        call.resolve()
    }

    @objc func isRunning(_ call: CAPPluginCall) {
        call.resolve([
            "running": driverId != nil && locationManager.isUpdatingLocation
        ])
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if status == .authorizedWhenInUse {
            if !didRequestAlways {
                didRequestAlways = true
                manager.requestAlwaysAuthorization()
            }
            if driverId != nil {
                manager.startUpdatingLocation()
            }
        } else if status == .authorizedAlways {
            if driverId != nil {
                manager.startUpdatingLocation()
            }
        }
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last else { return }

        let nowMs = Date().timeIntervalSince1970 * 1000
        if let last = lastSentLocation {
            let elapsed = nowMs - lastSentAt
            let distance = location.distance(from: last)
            if elapsed < minIntervalMs && distance < minDistanceMeters {
                return
            }
        }

        lastSentAt = nowMs
        lastSentLocation = location

        notifyListeners("locationUpdate", data: [
            "lat": location.coordinate.latitude,
            "lng": location.coordinate.longitude,
            "accuracy": location.horizontalAccuracy,
            "timestamp": nowMs
        ])

        sendLocationToBackend(location)
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        notifyListeners("locationError", data: [
            "message": error.localizedDescription
        ])
    }

    private func sendLocationToBackend(_ location: CLLocation) {
        guard let driverId = driverId,
              let token = accessToken,
              let base = apiBaseUrl,
              let encodedId = driverId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(base)/drivers/\(encodedId)/location") else {
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        let body: [String: Any] = [
            "latitude": location.coordinate.latitude,
            "longitude": location.coordinate.longitude,
            "accuracy": location.horizontalAccuracy,
            "background": true
        ]
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)

        URLSession.shared.dataTask(with: request) { [weak self] _, response, error in
            if let error = error {
                DispatchQueue.main.async {
                    self?.notifyListeners("uploadError", data: [
                        "message": error.localizedDescription
                    ])
                }
                return
            }
            if let http = response as? HTTPURLResponse, http.statusCode >= 400 {
                DispatchQueue.main.async {
                    self?.notifyListeners("uploadError", data: [
                        "status": http.statusCode
                    ])
                }
            }
        }.resume()
    }
}
