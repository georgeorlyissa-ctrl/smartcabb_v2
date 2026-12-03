#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Génère le manuel de formation des chauffeurs SmartCabb (PPTX 16:9).
Usage : python scripts/build-driver-training-pptx.py
Sortie : docs/formation/SMARTCABB_Manuel_de_Formation_Chauffeurs_2026.pptx
"""

import os
import sys
from pathlib import Path

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "docs" / "formation"
CROP_DIR = ROOT / "docs" / "exports" / "formation-crops"
ASSETS = ROOT / "docs" / "exports" / "brochure-assets" / "model" / "ppt" / "media"
SHOTS = ROOT / "docs" / "exports" / "brochure-shots"
PUBLIC = ROOT / "public"

OUT_DIR.mkdir(parents=True, exist_ok=True)
CROP_DIR.mkdir(parents=True, exist_ok=True)

# ─── Palette ────────────────────────────────────────────────────────────────
NAVY = RGBColor(0x0B, 0x1F, 0x33)
NAVY_2 = RGBColor(0x12, 0x2E, 0x4A)
NAVY_3 = RGBColor(0x1B, 0x3A, 0x5C)
GREEN = RGBColor(0x1E, 0x7A, 0x5A)
GREEN_DARK = RGBColor(0x14, 0x5C, 0x43)
GREEN_LIGHT = RGBColor(0xE8, 0xF5, 0xEF)
BLUE = RGBColor(0x0B, 0x4A, 0x8F)
BLUE_BRIGHT = RGBColor(0x00, 0x7A, 0xFF)
BLUE_LIGHT = RGBColor(0xE8, 0xF1, 0xFB)
YELLOW = RGBColor(0xF2, 0xB7, 0x05)
YELLOW_DARK = RGBColor(0xC7, 0x8F, 0x00)
YELLOW_LIGHT = RGBColor(0xFF, 0xF7, 0xDB)
RED = RGBColor(0xC0, 0x39, 0x2B)
RED_LIGHT = RGBColor(0xFD, 0xEC, 0xEA)
GRAY_BG = RGBColor(0xF2, 0xF3, 0xF5)
GRAY_TEXT = RGBColor(0x5B, 0x67, 0x70)
GRAY_LINE = RGBColor(0xDD, 0xE4, 0xEC)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)

FONT = "Arial"

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
BLANK = prs.slide_layouts[6]


# ─── Helpers ────────────────────────────────────────────────────────────────
def add_slide(bg=GRAY_BG):
    slide = prs.slides.add_slide(BLANK)
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = bg
    return slide


def add_rect(slide, x, y, w, h, fill, line=None, radius=None, shape=MSO_SHAPE.RECTANGLE):
    shp = slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
    if fill is None:
        shp.fill.background()
    else:
        shp.fill.solid()
        shp.fill.fore_color.rgb = fill
    if line:
        shp.line.color.rgb = line
        shp.line.width = Pt(0.75)
    else:
        shp.line.fill.background()
    shp.shadow.inherit = False
    if radius is not None and shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        try:
            shp.adjustments[0] = radius
        except Exception:
            pass
    return shp


def add_text(
    slide,
    x,
    y,
    w,
    h,
    text,
    size=14,
    color=NAVY,
    bold=False,
    align=PP_ALIGN.LEFT,
    anchor=MSO_ANCHOR.TOP,
    font=FONT,
    line_spacing=1.0,
    space_after=0,
    italic=False,
):
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = box.text_frame
    tf.word_wrap = True
    tf.margin_left = 0
    tf.margin_right = 0
    tf.margin_top = 0
    tf.margin_bottom = 0
    tf.vertical_anchor = anchor
    p = tf.paragraphs[0]
    p.alignment = align
    p.line_spacing = line_spacing
    p.space_after = Pt(space_after)
    run = p.add_run()
    run.text = text
    run.font.name = font
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = color
    return box


def add_rich(slide, x, y, w, h, paragraphs, anchor=MSO_ANCHOR.TOP):
    """paragraphs = [[(text, size, color, bold), ...], ...]"""
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = box.text_frame
    tf.word_wrap = True
    tf.margin_left = 0
    tf.margin_right = 0
    tf.margin_top = 0
    tf.margin_bottom = 0
    tf.vertical_anchor = anchor
    for idx, runs in enumerate(paragraphs):
        p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
        p.space_after = Pt(4)
        p.line_spacing = 1.0
        for text, size, color, bold in runs:
            r = p.add_run()
            r.text = text
            r.font.name = FONT
            r.font.size = Pt(size)
            r.font.bold = bold
            r.font.color.rgb = color
    return box


def cover_image(path, w, h, name, box=None):
    path = Path(path)
    if not path.exists():
        return None
    out = CROP_DIR / name
    im = Image.open(path).convert("RGB")
    if box:
        im = im.crop(box)
    target = w / h
    sw, sh = im.size
    src = sw / sh
    if src > target:
        new_w = int(sh * target)
        left = (sw - new_w) // 2
        im = im.crop((left, 0, left + new_w, sh))
    else:
        new_h = int(sw / target)
        top = (sh - new_h) // 2
        im = im.crop((0, top, sw, top + new_h))
    im.save(out, quality=92)
    return out


def add_image_fill(slide, path, x, y, w, h, name, box=None):
    cropped = cover_image(path, w, h, name, box=box)
    if cropped:
        return slide.shapes.add_picture(str(cropped), Inches(x), Inches(y), Inches(w), Inches(h))
    return None


def add_image_fit(slide, path, x, y, max_w, max_h):
    path = Path(path)
    if not path.exists():
        return None
    with Image.open(path) as im:
        iw, ih = im.size
    ratio = min(max_w / iw, max_h / ih)
    w, h = iw * ratio, ih * ratio
    return slide.shapes.add_picture(
        str(path), Inches(x + (max_w - w) / 2), Inches(y + (max_h - h) / 2), Inches(w), Inches(h)
    )


def add_phone(slide, path, x, y, w, h, pad=0.12, fill=True):
    add_rect(slide, x - pad, y - pad, w + 2 * pad, h + 2 * pad, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
    if fill:
        add_image_fill(slide, path, x, y, w, h, f"phone-{Path(path).stem}-{int(w*100)}x{int(h*100)}.jpg")
    else:
        add_image_fit(slide, path, x, y, w, h)


def add_header(slide, section, title, subtitle=None, page=None):
    add_text(slide, 0.6, 0.32, 4, 0.28, "SMARTCABB", 10, NAVY, True)
    add_text(slide, 8.2, 0.34, 4.5, 0.28, section.upper(), 8.5, GRAY_TEXT, False, PP_ALIGN.RIGHT)
    title_size = 27 if len(title) < 55 else 24
    add_text(slide, 0.6, 0.72, 11.9, 0.65, title, title_size, NAVY, True)
    add_rect(slide, 0.6, 1.43, 0.72, 0.055, GREEN)
    if subtitle:
        add_text(slide, 0.6, 1.62, 11.9, 0.42, subtitle, 13.5, GRAY_TEXT)
    add_footer(slide, page)


def add_footer(slide, page=None):
    add_rect(slide, 0.6, 7.08, 12.13, 0.008, GRAY_LINE)
    add_text(slide, 0.6, 7.16, 8, 0.2, "Manuel de formation des chauffeurs • Édition 2026", 7.5, GRAY_TEXT)
    if page is not None:
        add_text(slide, 11.8, 7.16, 0.9, 0.2, str(page), 7.5, GRAY_TEXT, False, PP_ALIGN.RIGHT)


def add_circle(slide, x, y, d, fill, text=None, text_color=WHITE, size=12, bold=True):
    shp = add_rect(slide, x, y, d, d, fill, shape=MSO_SHAPE.OVAL)
    if text:
        add_text(slide, x, y - 0.015, d, d, text, size, text_color, bold, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
    return shp


def add_card(slide, x, y, w, h, number, title, body, accent=GREEN, title_size=12.5, body_size=10.5):
    add_rect(slide, x, y, w, h, WHITE, GRAY_LINE, 0.07, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_rect(slide, x, y, 0.075, h, accent)
    add_circle(slide, x + 0.22, y + 0.2, 0.38, accent, number, size=10.5)
    add_text(slide, x + 0.73, y + 0.2, w - 0.9, 0.3, title, title_size, NAVY, True)
    add_text(slide, x + 0.73, y + 0.55, w - 0.9, h - 0.62, body, body_size, GRAY_TEXT, line_spacing=1.08)


def add_pill(slide, x, y, w, h, text, fill, color=WHITE, size=8.5, bold=True):
    add_rect(slide, x, y, w, h, fill, radius=0.5, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    add_text(slide, x, y - 0.005, w, h, text, size, color, bold, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)


def add_section(slide, number, title, subtitle, bg=NAVY):
    add_text(slide, 0.8, 1.45, 2.2, 2.2, number, 88, RGBColor(0x1E, 0x3A, 0x52), True)
    add_rect(slide, 0.85, 3.55, 0.9, 0.07, YELLOW)
    add_text(slide, 0.8, 3.75, 10.8, 0.8, title, 34, WHITE, True)
    add_text(slide, 0.8, 4.55, 9.8, 0.8, subtitle, 14, RGBColor(0xC9, 0xD5, 0xE0), line_spacing=1.15)
    # Logo blanc
    add_rect(slide, 11.25, 0.55, 1.3, 1.3, WHITE, radius=0.16, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    logo = ASSETS / "image1.jpeg"
    if logo.exists():
        add_image_fit(slide, logo, 11.38, 0.68, 1.04, 1.04)
    add_text(slide, 11.2, 6.85, 1.5, 0.25, "SMARTCABB", 8, WHITE, True, PP_ALIGN.RIGHT)


def add_bullets(slide, x, y, w, h, items, size=12, color=NAVY, bullet_color=GREEN, gap=0.42):
    for idx, item in enumerate(items):
        yy = y + idx * gap
        add_circle(slide, x, yy + 0.04, 0.16, bullet_color, size=7)
        add_text(slide, x + 0.3, yy, w - 0.3, gap, item, size, color, line_spacing=1.02)


def add_table(slide, x, y, w, h, headers, rows, col_widths=None, header_fill=NAVY, font_size=9.5):
    shape = slide.shapes.add_table(len(rows) + 1, len(headers), Inches(x), Inches(y), Inches(w), Inches(h))
    table = shape.table
    if col_widths:
        for i, cw in enumerate(col_widths):
            table.columns[i].width = Inches(cw)
    for j, header in enumerate(headers):
        cell = table.cell(0, j)
        cell.fill.solid()
        cell.fill.fore_color.rgb = header_fill
        cell.margin_left = Inches(0.08)
        cell.margin_right = Inches(0.08)
        cell.margin_top = Inches(0.05)
        cell.margin_bottom = Inches(0.05)
        p = cell.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.LEFT
        r = p.add_run()
        r.text = header
        r.font.name = FONT
        r.font.size = Pt(font_size)
        r.font.bold = True
        r.font.color.rgb = WHITE
    for i, row in enumerate(rows, start=1):
        for j, value in enumerate(row):
            cell = table.cell(i, j)
            cell.fill.solid()
            cell.fill.fore_color.rgb = WHITE if i % 2 else RGBColor(0xF8, 0xFA, 0xFC)
            cell.margin_left = Inches(0.08)
            cell.margin_right = Inches(0.08)
            cell.margin_top = Inches(0.04)
            cell.margin_bottom = Inches(0.04)
            p = cell.text_frame.paragraphs[0]
            p.alignment = PP_ALIGN.LEFT
            r = p.add_run()
            r.text = str(value)
            r.font.name = FONT
            r.font.size = Pt(font_size)
            r.font.color.rgb = NAVY
    return table


def add_note(slide, x, y, w, h, title, text, accent=YELLOW, bg=YELLOW_LIGHT, title_color=NAVY):
    add_rect(slide, x, y, w, h, bg, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    add_rect(slide, x, y, 0.07, h, accent)
    add_text(slide, x + 0.2, y + 0.12, w - 0.35, 0.25, title, 10, title_color, True)
    add_text(slide, x + 0.2, y + 0.38, w - 0.35, h - 0.45, text, 9, GRAY_TEXT, line_spacing=1.08)


def add_step(slide, x, y, number, title, body, accent=GREEN, w=5.6):
    add_circle(slide, x, y, 0.42, accent, str(number), size=10)
    add_text(slide, x + 0.58, y - 0.02, w - 0.58, 0.28, title, 12, NAVY, True)
    add_text(slide, x + 0.58, y + 0.27, w - 0.58, 0.55, body, 10, GRAY_TEXT, line_spacing=1.05)


def add_icon_card(slide, x, y, w, h, symbol, title, body, accent=GREEN):
    add_rect(slide, x, y, w, h, WHITE, GRAY_LINE, 0.07, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_circle(slide, x + 0.18, y + 0.18, 0.38, accent, symbol, size=12)
    add_text(slide, x + 0.65, y + 0.18, w - 0.78, 0.28, title, 10.5, NAVY, True)
    add_text(slide, x + 0.18, y + 0.66, w - 0.36, h - 0.75, body, 9, GRAY_TEXT, line_spacing=1.05)


# ─── Slides ─────────────────────────────────────────────────────────────────
page = 1

# 1. Couverture
s = add_slide(NAVY)
add_rect(s, 0, 0, 7.4, 7.5, NAVY)
add_image_fill(s, ASSETS / "image2.jpeg", 7.4, 0, 5.933, 7.5, "cover-driver.jpg", box=(0, 0, 921, 1000))
add_rect(s, 7.4, 0, 0.05, 7.5, YELLOW)

add_rect(s, 0.75, 0.65, 0.95, 0.95, WHITE, radius=0.16, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_image_fit(s, ASSETS / "image1.jpeg", 0.83, 0.73, 0.79, 0.79)

add_text(s, 0.78, 1.85, 5.8, 0.35, "SMARTCABB", 14, WHITE, True)
add_text(s, 0.78, 2.35, 6.1, 1.9, "MANUEL DE FORMATION\nDES CHAUFFEURS", 37, WHITE, True, line_spacing=1.02)
add_text(s, 0.78, 4.45, 4.5, 0.3, "Édition 2026", 14, YELLOW, True)
add_text(s, 0.78, 4.95, 5.6, 0.6, "Professionnalisme  •  Sécurité  •  Qualité de service", 11.5, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 0.78, 6.75, 4, 0.25, "smartcabb.com", 9, RGBColor(0x93, 0xA8, 0xBC), True)

# 2. Bienvenue
page = 2
s = add_slide()
add_header(s, "Introduction", "Bienvenue chez SmartCabb", "Un transport intelligent commence par un chauffeur professionnel.", page)
add_text(s, 0.6, 2.15, 11.8, 0.9, "Ce manuel présente les fondamentaux à maîtriser pour travailler avec SmartCabb, utiliser l’application chauffeur et offrir une expérience fiable, sûre et cohérente à chaque passager.", 15, NAVY, line_spacing=1.2)
add_card(s, 0.6, 4.35, 3.8, 1.55, "01", "SÉCURITÉ", "Conduite responsable et respect du code de la route.", GREEN)
add_card(s, 4.75, 4.35, 3.8, 1.55, "02", "SERVICE", "Ponctualité, courtoisie, discrétion et qualité.", BLUE)
add_card(s, 8.9, 4.35, 3.8, 1.55, "03", "DIGITAL", "Maîtrise de l’application et des étapes d’une course.", YELLOW)

# 3. Parcours
page = 3
s = add_slide()
add_header(s, "Canevas", "Parcours de formation", "Cinq modules, un atelier pratique et une évaluation finale.", page)
modules = [
    ("01", "SmartCabb & nos services", "Comprendre la mission, les catégories et les engagements."),
    ("02", "Le rôle du chauffeur", "Adopter les standards de professionnalisme et de sécurité."),
    ("03", "Prise en main de l’application", "S’inscrire, se connecter, se mettre en ligne et gérer les courses."),
    ("04", "Courses, paiements et gains", "Comprendre la commission, le portefeuille et les gains."),
    ("05", "Sécurité, qualité & conflits", "Réagir avec calme, méthode et professionnalisme."),
]
y = 1.95
for num, title, desc in modules:
    add_text(s, 0.65, y, 0.8, 0.45, num, 20, GREEN, True)
    add_text(s, 1.45, y + 0.02, 3.8, 0.35, title, 14, NAVY, True)
    add_text(s, 5.35, y + 0.04, 7.1, 0.45, desc, 11, GRAY_TEXT)
    add_rect(s, 1.45, y + 0.72, 10.9, 0.008, GRAY_LINE)
    y += 0.9

# 4. Section 1
page = 4
s = add_slide(NAVY)
add_section(s, "01", "SmartCabb & nos services", "Mission, catégories de service et rôle du chauffeur partenaire.")
add_text(s, 0.8, 6.85, 3, 0.25, "Manuel de formation • 2026", 8, RGBColor(0x93, 0xA8, 0xBC))

# 5. SmartCabb en bref
page = 5
s = add_slide()
add_header(s, "01 • Présentation", "SmartCabb en bref", "Une application qui met en relation un passager et un chauffeur professionnel.", page)
add_text(s, 0.6, 1.95, 6.4, 0.35, "NOTRE MISSION", 9, GREEN, True)
add_text(s, 0.6, 2.3, 6.5, 1.0, "Garantir un transport sûr, fiable et confortable, accessible à tous, grâce à un service professionnel et attentif aux besoins des clients.", 13.5, NAVY, line_spacing=1.15)
add_text(s, 0.6, 3.55, 6.4, 0.35, "NOTRE PROMESSE", 9, BLUE, True)
add_bullets(s, 0.6, 3.95, 6.3, 2.2, [
    "Prix connu à l’avance et paiement transparent.",
    "Suivi du trajet en temps réel et bouton SOS.",
    "Chauffeurs vérifiés et véhicules confortables.",
    "Support 24/7 et paiement Mobile Money ou espèces.",
], size=11.5, gap=0.45)
add_image_fill(s, ROOT / "public" / "hero-smartcabb.jpg", 7.3, 1.95, 5.35, 4.55, "brief-hero.jpg")
add_rect(s, 7.3, 1.95, 5.35, 4.55, None, WHITE, 0.03, MSO_SHAPE.ROUNDED_RECTANGLE)

# 6. Catégories
page = 6
s = add_slide()
add_header(s, "01 • Présentation", "Nos catégories de service", "Chaque catégorie répond à un besoin et à un tarif précis.", page)
cats = [
    ("STANDARD", "3 places", "Climatisé • Économique", "Déplacements quotidiens", "6 $/h jour\n10 $/h nuit", GREEN, False),
    ("CONFORT", "3 places + Data", "Climatisé • Élégant", "Voyager avec plus de style", "10 $/h jour\n15 $/h nuit", BLUE, False),
    ("FAMILIALE", "7 places + Data", "Climatisé • Famille/groupe", "Familles et groupes", "12 $/h jour\n15 $/h nuit", YELLOW, True),
    ("BUSINESS", "4 places VIP", "Climatisé • WiFi", "Rendez-vous d’affaires", "160 $/jour\nLocation uniquement", NAVY, True),
]
x = 0.6
for name, places, features, ideal, price, accent, reservation in cats:
    add_rect(s, x, 1.95, 2.9, 3.65, WHITE, GRAY_LINE, 0.07, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_rect(s, x, 1.95, 2.9, 0.12, accent)
    add_text(s, x + 0.25, 2.22, 2.4, 0.35, name, 13.5, NAVY, True)
    add_text(s, x + 0.25, 2.62, 2.4, 0.3, places, 9.5, accent, True)
    add_text(s, x + 0.25, 3.05, 2.4, 0.3, features, 9, GRAY_TEXT)
    add_text(s, x + 0.25, 3.42, 2.4, 0.35, ideal, 9, NAVY, True)
    if reservation:
        add_pill(s, x + 0.25, 3.82, 1.55, 0.26, "SUR RÉSERVATION", accent, WHITE if accent != YELLOW else NAVY, 7)
    add_rect(s, x + 0.25, 4.25, 2.4, 0.008, GRAY_LINE)
    add_text(s, x + 0.25, 4.42, 2.4, 0.7, price, 10.5, NAVY, True, line_spacing=1.1)
    x += 3.1
add_note(s, 0.6, 6.35, 11.9, 0.5, "À RETENIR", "La catégorie du véhicule doit correspondre à la fiche du chauffeur. Business et Familiale sont proposées sur réservation.", YELLOW)

# 7. Rôle
page = 7
s = add_slide()
add_header(s, "02 • Choix & rôle", "Le rôle du chauffeur", "Plus qu’un chauffeur : l’image vivante de SmartCabb.", page)
add_text(s, 0.6, 1.95, 6.0, 1.0, "Le conducteur est à la fois garant de la sécurité, premier contact avec le client et gardien du véhicule.", 13, NAVY, line_spacing=1.15)
add_image_fill(s, ROOT / "public" / "photo_conducteur_smartcabb2026.jpeg", 7.1, 1.95, 5.55, 4.7, "role-driver.jpg")
add_rect(s, 7.1, 1.95, 5.55, 4.7, None, WHITE, 0.03, MSO_SHAPE.ROUNDED_RECTANGLE)
for idx, (num, title) in enumerate([
    ("01", "Assurer la sécurité"),
    ("02", "Représenter l’image de l’entreprise"),
    ("03", "Offrir un service de qualité"),
    ("04", "Protéger le véhicule"),
    ("05", "Respecter les règles internes"),
    ("06", "Être digne de confiance"),
]):
    col = idx % 2
    row = idx // 2
    xx = 0.6 + col * 3.15
    yy = 3.35 + row * 0.9
    add_circle(s, xx, yy, 0.36, GREEN if col == 0 else BLUE, num, size=8.5)
    add_text(s, xx + 0.5, yy + 0.02, 2.55, 0.65, title, 10, NAVY, True, line_spacing=1.0)

# 8. Standards
page = 8
s = add_slide()
add_header(s, "02 • Choix & rôle", "Les standards du professionnel", "Le savoir-être compte autant que la conduite.", page)
add_rect(s, 0.6, 1.95, 5.8, 4.6, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_rect(s, 0.6, 1.95, 0.09, 4.6, GREEN)
add_text(s, 0.95, 2.15, 5.2, 0.35, "À FAIRE", 11, GREEN, True)
add_bullets(s, 0.95, 2.65, 5.15, 3.6, [
    "Tenue propre, correcte et professionnelle.",
    "Politesse, respect et discrétion avec le client.",
    "Ponctualité et respect des horaires.",
    "Conduite souple et respect du code de la route.",
    "Téléphone en mode mains libres, jamais en conduite.",
    "Véhicule propre, climatisé et en bon état.",
    "Honnêteté sur le prix, le trajet et le paiement.",
], size=10.5, gap=0.47)
add_rect(s, 6.95, 1.95, 5.8, 4.6, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_rect(s, 6.95, 1.95, 0.09, 4.6, RED)
add_text(s, 7.3, 2.15, 5.2, 0.35, "À ÉVITER ABSOLUMENT", 11, RED, True)
add_bullets(s, 7.3, 2.65, 5.15, 3.6, [
    "Alcool ou drogue au travail.",
    "Violence verbale ou physique.",
    "Négligence du véhicule ou défaut d’entretien.",
    "Retards répétés, surtout sur réservation.",
    "Non-respect du client ou discrimination.",
    "Usage abusif du téléphone en conduite.",
    "Non-respect des règles internes SmartCabb.",
], size=10.5, gap=0.47, bullet_color=RED)

# 9. Documents
page = 9
s = add_slide()
add_header(s, "02 • Choix & rôle", "Documents et équipements obligatoires", "À préparer avant la validation au bureau SmartCabb.", page)
docs = [
    ("01", "Permis de conduire", "Valide, catégorie adaptée au véhicule."),
    ("02", "Volet jaune ou carte rose", "Document d’immatriculation du véhicule."),
    ("03", "Attestation d’assurance", "En cours de validité."),
    ("04", "Carte grise du véhicule", "Nom, plaque et caractéristiques conformes."),
    ("05", "2 photos passeport", "Récentes, fond neutre."),
    ("06", "Téléphone Android + chargeur", "Fonctionnel, avec données mobiles et batterie."),
]
for idx, (num, title, body) in enumerate(docs):
    col = idx % 2
    row = idx // 2
    add_icon_card(s, 0.6 + col * 3.05, 1.95 + row * 1.28, 2.85, 1.12, num, title, body, GREEN if col == 0 else BLUE)
add_note(s, 6.8, 2.0, 5.9, 2.2, "VALIDATION PHYSIQUE", "La candidature se fait en ligne, mais la validation définitive du profil intervient après vérification des documents physiques au bureau. Adresse : 63, Avenue Colonel MONDJIBA, C/ Ngaliema, Kinshasa.", YELLOW)
add_note(s, 6.8, 4.45, 5.9, 1.55, "PHOTO DE PROFIL", "La photo réelle du chauffeur est obligatoire. Toute modification après validation est soumise à une nouvelle vérification au bureau.", GREEN, GREEN_LIGHT)

# 10. Section 2
page = 10
s = add_slide(NAVY)
add_section(s, "02", "Démarrer avec l’application", "Téléchargement, connexion, candidature et validation du compte.")
add_text(s, 0.8, 6.85, 3, 0.25, "Manuel de formation • 2026", 8, RGBColor(0x93, 0xA8, 0xBC))

# 11. Installer
page = 11
s = add_slide()
add_header(s, "03 • Application", "Télécharger et installer l’application", "L’application chauffeur est disponible sur Google Play.", page)
add_step(s, 0.6, 2.0, 1, "Ouvrir Google Play", "Recherchez « SmartCabb » ou utilisez le lien officiel.", GREEN)
add_step(s, 0.6, 2.95, 2, "Installer l’application", "Vérifiez l’éditeur et laissez l’installation se terminer.", BLUE)
add_step(s, 0.6, 3.9, 3, "Ouvrir et autoriser", "Acceptez les notifications, le GPS et l’accès au stockage pour les photos.", YELLOW)
add_step(s, 0.6, 4.85, 4, "Se connecter", "Utilisez le numéro et le mot de passe de votre inscription.", GREEN)
add_phone(s, SHOTS / "login.png", 8.55, 1.15, 3.3, 5.55)
add_note(s, 0.6, 5.95, 7.2, 0.75, "LIEN OFFICIEL", "play.google.com/store/apps/details?id=com.smartcabb.app — n’installez jamais un APK reçu par WhatsApp ou par un tiers.", YELLOW)

# 12. Connexion
page = 12
s = add_slide()
add_header(s, "03 • Application", "Se connecter à l’espace chauffeur", "Un numéro, un mot de passe, et vous êtes prêt.", page)
add_step(s, 0.6, 2.0, 1, "Saisir le numéro", "Le numéro renseigné lors de l’inscription (+243…).", GREEN)
add_step(s, 0.6, 2.95, 2, "Saisir le mot de passe", "8 caractères minimum, avec majuscule, minuscule et chiffre.", BLUE)
add_step(s, 0.6, 3.9, 3, "Accéder au tableau de bord", "Le bouton ouvre votre espace chauffeur.", YELLOW)
add_step(s, 0.6, 4.85, 4, "Mot de passe oublié", "Recevez un code SMS et créez un nouveau mot de passe.", GREEN)
add_phone(s, SHOTS / "login.png", 8.55, 1.15, 3.3, 5.55)
add_note(s, 0.6, 5.95, 7.2, 0.75, "À SAVOIR", "Le numéro doit être exactement celui de l’inscription. En cas de blocage, contactez le support avant de créer un doublon.", GREEN, GREEN_LIGHT)

# 13. Inscription étape 1
page = 13
s = add_slide()
add_header(s, "03 • Application", "Créer sa candidature — étape 1", "Identité, contact et photo : la base de votre dossier.", page)
add_step(s, 0.6, 2.0, 1, "Nom complet", "Écrivez votre nom tel qu’il figure sur vos documents.", GREEN)
add_step(s, 0.6, 2.85, 2, "Téléphone", "Numéro à 9 ou 10 chiffres, précédé de +243.", BLUE)
add_step(s, 0.6, 3.7, 3, "Mot de passe", "8 caractères minimum : majuscule, minuscule et chiffre.", YELLOW)
add_step(s, 0.6, 4.55, 4, "Photo de profil", "Photo réelle, JPG, 1 Mo maximum. Pas de logo ni d’image floue.", GREEN)
add_step(s, 0.6, 5.4, 5, "Conditions", "Lisez et acceptez les conditions d’utilisation et la politique de confidentialité.", BLUE)
add_phone(s, ASSETS / "image9.jpeg", 8.65, 1.0, 2.8, 5.85, fill=False)

# 14. Inscription étape 2
page = 14
s = add_slide()
add_header(s, "03 • Application", "Créer sa candidature — étape 2", "Renseignez votre véhicule et joignez les photos demandées.", page)
add_step(s, 0.6, 2.0, 1, "Photo du véhicule", "Obligatoire, JPG, 1 Mo maximum, prise récente.", GREEN)
add_step(s, 0.6, 2.85, 2, "Marque et modèle", "Sélectionnez le véhicule dans la liste officielle.", BLUE)
add_step(s, 0.6, 3.7, 3, "Plaque et couleur", "Exemple : CD-1234-KIN, Noir. Vérifiez la conformité.", YELLOW)
add_step(s, 0.6, 4.55, 4, "Catégorie", "Standard, Confort, Familiale ou Business.", GREEN)
add_step(s, 0.6, 5.4, 5, "Envoyer la candidature", "Vérifiez toutes les informations avant de soumettre.", BLUE)
add_phone(s, ASSETS / "image8.jpeg", 8.65, 1.0, 2.8, 5.85, fill=False)

# 15. Validation et approbation
page = 15
s = add_slide()
add_header(s, "03 • Application", "Validation du dossier et approbation", "Le compte est activé après vérification des documents.", page)
add_text(s, 0.6, 1.95, 5.7, 0.35, "DOCUMENTS À DÉPOSER AU BUREAU", 9, GREEN, True)
add_bullets(s, 0.6, 2.35, 5.7, 2.4, [
    "Permis de conduire valide.",
    "Volet jaune ou carte rose.",
    "Attestation d’assurance.",
    "Carte grise du véhicule.",
], size=11.5, gap=0.48)
add_text(s, 0.6, 4.75, 5.7, 0.35, "DÉLAI ET SUIVI", 9, BLUE, True)
add_text(s, 0.6, 5.1, 5.7, 0.9, "Validation sous 48 h après réception du dossier complet. Vous recevez une notification dès que le compte est approuvé.", 11.5, NAVY, line_spacing=1.15)
statuses = [
    ("EN ATTENTE", "Dossier reçu, vérification en cours. Ne créez pas un second compte.", YELLOW, YELLOW_LIGHT),
    ("APPROUVÉ", "Vous pouvez vous connecter, recharger et vous mettre en ligne.", GREEN, GREEN_LIGHT),
    ("REJETÉ / SUSPENDU", "Contactez le support pour connaître le motif et corriger.", RED, RED_LIGHT),
]
y = 1.95
for title, body, color, bg in statuses:
    add_rect(s, 6.85, y, 5.85, 1.18, bg, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    add_rect(s, 6.85, y, 0.08, 1.18, color)
    add_text(s, 7.15, y + 0.15, 5.3, 0.28, title, 10.5, color, True)
    add_text(s, 7.15, y + 0.47, 5.3, 0.6, body, 9.5, GRAY_TEXT, line_spacing=1.05)
    y += 1.35
add_note(s, 6.85, 6.0, 5.85, 0.65, "PHOTO", "Toute nouvelle photo de profil doit être validée au bureau avant de poursuivre les courses.", YELLOW)

# 16. Autorisations
page = 16
s = add_slide()
add_header(s, "03 • Application", "Autorisations et réglages indispensables", "Sans ces réglages, vous pouvez ne pas recevoir les courses.", page)
settings = [
    ("GPS", "Toujours", "Autorisez la localisation « Tout le temps » pour être géolocalisé.", GREEN),
    ("NOTIFICATIONS", "Autorisées", "Activez les notifications et le son pour les nouvelles courses.", BLUE),
    ("BATTERIE", "Non optimisée", "Désactivez l’optimisation de batterie pour SmartCabb.", YELLOW),
    ("SON", "Activé", "Montez le volume multimédia et testez la sonnerie.", GREEN),
    ("INTERNET", "Stable", "Privilégiez les données mobiles ou un WiFi fiable.", BLUE),
]
for idx, (title, value, body, color) in enumerate(settings):
    col = idx % 2
    row = idx // 2
    x = 0.6 + col * 3.05
    y = 1.95 + row * 1.35
    if idx == 4:
        x = 6.65
        y = 4.65
    add_rect(s, x, y, 2.85, 1.18, WHITE, GRAY_LINE, 0.07, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_text(s, x + 0.18, y + 0.14, 2.5, 0.25, title, 9, color, True)
    add_text(s, x + 0.18, y + 0.4, 2.5, 0.3, value, 13, NAVY, True)
    add_text(s, x + 0.18, y + 0.72, 2.5, 0.4, body, 8.5, GRAY_TEXT, line_spacing=1.0)
add_note(s, 0.6, 6.0, 11.9, 0.65, "TEST RAPIDE", "Avant de vous mettre en ligne : vérifiez le GPS, le son, les notifications et la connexion. Un test vaut mieux qu’une course manquée.", GREEN, GREEN_LIGHT)

# 17. Section 3
page = 17
s = add_slide(NAVY)
add_section(s, "03", "Travailler avec l’application", "Du tableau de bord à la clôture de la course, étape par étape.")
add_text(s, 0.8, 6.85, 3, 0.25, "Manuel de formation • 2026", 8, RGBColor(0x93, 0xA8, 0xBC))

# 18. Dashboard
page = 18
s = add_slide()
add_header(s, "03 • Application", "Le tableau de bord", "Tout ce dont vous avez besoin avant de prendre la route.", page)
add_phone(s, SHOTS / "dashboard.png", 0.75, 1.95, 3.3, 4.95)
add_text(s, 4.55, 1.95, 8.0, 0.3, "LES ZONES À CONNAÎTRE", 9, GREEN, True)
items = [
    ("01", "Profil et statut", "Nom, téléphone, note et bouton EN LIGNE / HORS LIGNE."),
    ("02", "Indicateurs", "Note, nombre de courses et gains."),
    ("03", "Mes soldes", "Crédit, gains et bonus, avec la commission appliquée."),
    ("04", "Mon véhicule", "Marque, modèle, plaque, catégorie et couleur."),
    ("05", "Navigation", "Accueil, Courses, Gains et Profil en bas d’écran."),
]
for idx, (num, title, body) in enumerate(items):
    y = 2.4 + idx * 0.87
    add_circle(s, 4.55, y, 0.34, GREEN if idx % 2 == 0 else BLUE, num, size=8)
    add_text(s, 5.0, y - 0.01, 7.4, 0.28, title, 11, NAVY, True)
    add_text(s, 5.0, y + 0.25, 7.4, 0.45, body, 9.5, GRAY_TEXT, line_spacing=1.0)
add_note(s, 4.55, 6.3, 8.0, 0.55, "CONSEIL", "Rechargez votre crédit avant de vous mettre en ligne : le tableau de bord vous alerte si le solde est insuffisant.", YELLOW)

# 19. En ligne / hors ligne
page = 19
s = add_slide()
add_header(s, "03 • Application", "Se mettre en ligne / hors ligne", "Vous ne recevez des courses que lorsque vous êtes en ligne.", page)
add_bullets(s, 0.6, 2.0, 6.1, 2.5, [
    "Compte approuvé par SmartCabb.",
    "Crédit supérieur au minimum de votre catégorie.",
    "GPS activé et position correcte.",
    "Connexion internet stable.",
    "Notifications et son activés.",
], size=11.5, gap=0.48)
add_rect(s, 0.6, 4.7, 6.1, 1.35, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_circle(s, 0.85, 4.95, 0.55, GREEN, "✓", size=16)
add_text(s, 1.6, 4.95, 2.2, 0.3, "EN LIGNE", 14, GREEN, True)
add_text(s, 1.6, 5.3, 4.8, 0.45, "Vous êtes visible et pouvez recevoir des courses.", 9.5, GRAY_TEXT)
add_circle(s, 4.3, 4.95, 0.55, GRAY_TEXT, "—", size=16)
add_text(s, 5.0, 4.95, 1.8, 0.3, "HORS LIGNE", 12, GRAY_TEXT, True)
add_text(s, 5.0, 5.3, 1.5, 0.45, "Aucune course proposée.", 9, GRAY_TEXT)
add_text(s, 7.15, 1.95, 5.6, 0.3, "CRÉDIT MINIMUM PAR CATÉGORIE", 9, GREEN, True)
add_table(s, 7.15, 2.35, 5.55, 2.1, ["Catégorie", "Minimum"], [
    ["Standard", "2 520 CDF"],
    ["Confort", "4 200 CDF"],
    ["Business", "67 200 CDF"],
], col_widths=[3.0, 2.55], font_size=10)
add_note(s, 7.15, 4.75, 5.55, 1.55, "AUTOMATIQUE", "Dès que votre crédit passe sous le minimum, vous êtes automatiquement mis hors ligne. Rechargez pour redevenir éligible.", YELLOW)

# 20. Portefeuille et recharge
page = 20
s = add_slide()
add_header(s, "03 • Application", "Comprendre et recharger son portefeuille", "Crédit, gains, bonus : trois soldes à ne pas confondre.", page)
add_card(s, 0.6, 1.95, 3.8, 1.45, "01", "CRÉDIT", "Sert à recevoir les courses. Débité de la commission à chaque course.", BLUE, title_size=11, body_size=9.5)
add_card(s, 4.65, 1.95, 3.8, 1.45, "02", "GAINS", "Votre part nette après commission. Suivie dans l’historique.", GREEN, title_size=11, body_size=9.5)
add_card(s, 8.7, 1.95, 3.8, 1.45, "03", "BONUS", "Bonus fidélité, retirable selon les conditions du support.", YELLOW, title_size=11, body_size=9.5)
add_text(s, 0.6, 3.65, 8.0, 0.3, "RECHARGE", 9, GREEN, True)
add_text(s, 0.6, 4.0, 8.0, 0.9, "Minimum 5 000 CDF, maximum 1 000 000 CDF. Paiement par M-Pesa, Orange Money, Airtel Money ou Afrimoney. Validez la demande sur votre téléphone.", 11.5, NAVY, line_spacing=1.15)
add_text(s, 0.6, 5.15, 8.0, 0.3, "COMMISSION", 9, BLUE, True)
add_text(s, 0.6, 5.5, 8.0, 0.8, "15 % pour une course instantanée • 20 % pour une réservation. Vous gardez 85 % ou 80 % du montant.", 11.5, NAVY, line_spacing=1.15)
add_phone(s, SHOTS / "wallet.png", 8.75, 3.55, 3.2, 3.2)
add_note(s, 0.6, 6.45, 7.8, 0.45, "BON RÉFLEXE", "Rechargez avant de vous mettre en ligne et vérifiez le nouveau solde après validation.", YELLOW)

# 21. Recevoir une course
page = 21
s = add_slide()
add_header(s, "03 • Application", "Recevoir une course", "Une notification, 30 secondes pour décider.", page)
add_rect(s, 0.6, 1.95, 5.9, 4.55, NAVY, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_pill(s, 0.9, 2.2, 1.2, 0.3, "NOUVELLE COURSE", GREEN, WHITE, 7.5)
add_text(s, 0.9, 2.7, 5.3, 0.35, "Prise en charge", 9, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 0.9, 3.0, 5.3, 0.4, "Avenue du Commerce, Gombe", 14, WHITE, True)
add_text(s, 0.9, 3.55, 5.3, 0.35, "Destination", 9, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 0.9, 3.85, 5.3, 0.4, "Aéroport de N’djili", 14, WHITE, True)
add_text(s, 0.9, 4.45, 1.5, 0.3, "DISTANCE", 8, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 0.9, 4.7, 2.3, 0.4, "12,4 km", 17, YELLOW, True)
add_text(s, 3.3, 4.45, 1.5, 0.3, "PRIX", 8, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 3.3, 4.7, 2.6, 0.4, "15 000 CDF", 17, WHITE, True)
add_text(s, 0.9, 5.35, 5.3, 0.3, "30 secondes pour répondre", 9, RGBColor(0xC9, 0xD5, 0xE0))
add_rect(s, 0.9, 5.75, 2.3, 0.45, GREEN, radius=0.08, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 0.9, 5.78, 2.3, 0.4, "ACCEPTER", 10, WHITE, True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
add_rect(s, 3.4, 5.75, 2.3, 0.45, RGBColor(0x3A, 0x4A, 0x5C), radius=0.08, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 3.4, 5.78, 2.3, 0.4, "REFUSER", 10, WHITE, True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
add_step(s, 6.9, 2.0, 1, "Restez joignable", "Son activé, téléphone à portée, application ouverte.", GREEN)
add_step(s, 6.9, 2.95, 2, "Lisez les détails", "Prise en charge, destination, distance et prix.", BLUE)
add_step(s, 6.9, 3.9, 3, "Décidez vite", "Acceptez si vous êtes disponible et près du client.", YELLOW)
add_note(s, 6.9, 5.1, 5.8, 1.0, "À RETENIR", "Un refus injustifié ou une non-réponse répétée peut réduire votre visibilité et votre accès aux réservations.", RED, RED_LIGHT)

# 22. Accepter / naviguer
page = 22
s = add_slide()
add_header(s, "03 • Application", "Accepter et rejoindre le passager", "Trois étapes simples, un client rassuré.", page)
add_step(s, 0.6, 2.0, 1, "Accepter", "Confirmez la course et lancez la navigation.", GREEN)
add_step(s, 0.6, 3.0, 2, "Naviguer", "Suivez l’itinéraire vers le point de prise en charge.", BLUE)
add_step(s, 0.6, 4.0, 3, "Arriver", "Signalez votre arrivée et prévenez le passager.", YELLOW)
add_text(s, 0.6, 5.1, 6.0, 0.3, "BON À SAVOIR", 9, GREEN, True)
add_text(s, 0.6, 5.45, 6.0, 1.0, "3 minutes d’attente gratuites à l’arrivée. Au-delà, l’attente peut être facturée. Appelez ou écrivez via l’application.", 10.5, NAVY, line_spacing=1.1)
add_image_fill(s, ROOT / "public" / "hero-smartcabb.jpg", 7.0, 1.95, 5.7, 4.75, "route-map.jpg")
add_rect(s, 7.0, 1.95, 5.7, 4.75, None, WHITE, 0.03, MSO_SHAPE.ROUNDED_RECTANGLE)

# 23. Code et démarrage
page = 23
s = add_slide()
add_header(s, "03 • Application", "Code de confirmation et démarrage", "Le code protège le passager et vous protège.", page)
add_text(s, 0.6, 1.95, 5.5, 0.3, "DEMANDEZ LE CODE À 4 CHIFFRES", 9, GREEN, True)
for i in range(4):
    add_rect(s, 0.6 + i * 1.0, 2.35, 0.82, 0.95, WHITE, GREEN, 0.08, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_text(s, 0.6 + i * 1.0, 2.45, 0.82, 0.7, "_", 28, GREEN, True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
add_step(s, 0.6, 3.65, 1, "Demander", "Le passager reçoit un code à 4 chiffres.", GREEN)
add_step(s, 0.6, 4.45, 2, "Saisir", "Entrez le code dans l’application.", BLUE)
add_step(s, 0.6, 5.25, 3, "Vérifier", "Le code correct débloque le démarrage.", YELLOW)
add_rect(s, 7.0, 1.95, 5.7, 3.6, RED_LIGHT, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_rect(s, 7.0, 1.95, 0.09, 3.6, RED)
add_text(s, 7.3, 2.15, 5.1, 0.35, "NE DÉMARREZ JAMAIS SANS LE CODE", 10, RED, True)
add_text(s, 7.3, 2.6, 5.1, 2.7, "Le code confirme que le bon passager est à bord. Sans code, vous vous exposez à une contestation, à une annulation et à une perte de paiement.", 11, NAVY, line_spacing=1.15)
add_note(s, 7.0, 5.75, 5.7, 0.75, "VÉRIFIEZ AUSSI", "Le nombre de passagers, les bagages et la destination avant de démarrer.", YELLOW)

# 24. Pendant la course
page = 24
s = add_slide()
add_header(s, "03 • Application", "Pendant la course", "Sécurité, confort et professionnalisme jusqu’à la destination.", page)
add_bullets(s, 0.6, 2.0, 6.1, 3.3, [
    "Suivez l’itinéraire convenu ; justifiez tout détour.",
    "Respectez le code de la route et les limitations.",
    "Pas de téléphone en main, pas de musique sans accord.",
    "Vérifiez la climatisation et le confort du passager.",
    "Restez courtois, calme et discret.",
    "En cas d’incident, signalez-le immédiatement.",
], size=11.5, gap=0.52)
add_rect(s, 7.0, 1.95, 5.7, 2.2, NAVY, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 7.3, 2.15, 5.1, 0.35, "URGENCE", 9, YELLOW, True)
add_text(s, 7.3, 2.5, 5.1, 0.6, "SOS", 26, WHITE, True)
add_text(s, 7.3, 3.1, 5.1, 0.7, "Danger immédiat : agression, accident, menace. Priorité à la sécurité des personnes.", 10, RGBColor(0xD9, 0xE2, 0xEA))
add_rect(s, 7.0, 4.35, 5.7, 1.55, YELLOW_LIGHT, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_rect(s, 7.0, 4.35, 0.08, 1.55, YELLOW)
add_text(s, 7.3, 4.5, 5.1, 0.3, "INCIDENT", 9, YELLOW_DARK, True)
add_text(s, 7.3, 4.82, 5.1, 0.9, "Panne, crevaison, autre problème : utilisez « Signaler un incident » dans l’application.", 10, NAVY, line_spacing=1.1)
add_note(s, 7.0, 6.1, 5.7, 0.55, "RAPPEL", "Ne quittez pas l’écran de course et ne confirmez jamais un paiement non reçu.", RED, RED_LIGHT)

# 25. Terminer / payer
page = 25
s = add_slide()
add_header(s, "03 • Application", "Terminer la course et encaisser", "Un paiement vérifié est un paiement protégé.", page)
add_step(s, 0.6, 2.0, 1, "Clôturer la course", "Appuyez sur « Terminer » lorsque le passager est arrivé.", GREEN)
add_step(s, 0.6, 2.85, 2, "Vérifier le mode", "Espèces, Mobile Money ou portefeuille/carte.", BLUE)
add_step(s, 0.6, 3.7, 3, "Encaisser", "Comptez l’espèce ou vérifiez la réception Mobile Money.", YELLOW)
add_step(s, 0.6, 4.55, 4, "Confirmer", "Confirmez uniquement après réception effective.", GREEN)
add_rect(s, 7.0, 1.95, 5.7, 3.9, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 7.3, 2.15, 5.1, 0.3, "MONTANT DE LA COURSE", 9, GRAY_TEXT, True)
add_text(s, 7.3, 2.5, 5.1, 0.5, "15 000 CDF", 28, NAVY, True)
add_rect(s, 7.3, 3.15, 5.1, 0.008, GRAY_LINE)
add_text(s, 7.3, 3.35, 2.2, 0.3, "PAIEMENT", 8, GRAY_TEXT, True)
add_text(s, 7.3, 3.65, 2.2, 0.3, "Espèces", 12, NAVY, True)
add_text(s, 9.8, 3.35, 2.5, 0.3, "COMMISSION 15 %", 8, GRAY_TEXT, True)
add_text(s, 9.8, 3.65, 2.5, 0.3, "2 250 CDF", 12, RED, True)
add_text(s, 7.3, 4.15, 5.1, 0.35, "Gain net : 12 750 CDF", 12, GREEN, True)
add_text(s, 7.3, 4.65, 5.1, 0.9, "Ne confirmez jamais avant d’avoir l’argent. En cas de doute, contactez le support avant de clôturer.", 9.5, GRAY_TEXT, line_spacing=1.1)
add_note(s, 0.6, 5.65, 6.0, 0.8, "REÇU", "Le passager peut retrouver le détail dans son historique. Vous aussi, via l’onglet Gains.", YELLOW)

# 26. Commission
page = 26
s = add_slide()
add_header(s, "03 • Application", "Commission et gain net", "15 % course instantanée • 20 % réservation.", page)
add_rect(s, 0.6, 1.95, 5.9, 3.1, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 0.9, 2.15, 5.3, 0.3, "COURSE INSTANTANÉE", 9, GREEN, True)
add_text(s, 0.9, 2.5, 5.3, 0.5, "15 % de commission", 20, NAVY, True)
add_text(s, 0.9, 3.1, 5.3, 0.4, "Exemple : 10 000 CDF", 12, GRAY_TEXT)
add_text(s, 0.9, 3.55, 5.3, 0.5, "Commission 1 500 CDF  •  Net 8 500 CDF", 13, GREEN, True)
add_text(s, 0.9, 4.2, 5.3, 0.6, "Vous gardez 85 % du montant de la course.", 10.5, GRAY_TEXT)
add_rect(s, 6.8, 1.95, 5.9, 3.1, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 7.1, 2.15, 5.3, 0.3, "RÉSERVATION", 9, BLUE, True)
add_text(s, 7.1, 2.5, 5.3, 0.5, "20 % de commission", 20, NAVY, True)
add_text(s, 7.1, 3.1, 5.3, 0.4, "Exemple : 10 000 CDF", 12, GRAY_TEXT)
add_text(s, 7.1, 3.55, 5.3, 0.5, "Commission 2 000 CDF  •  Net 8 000 CDF", 13, BLUE, True)
add_text(s, 7.1, 4.2, 5.3, 0.6, "Vous gardez 80 % du montant de la course.", 10.5, GRAY_TEXT)
add_text(s, 0.6, 5.35, 11.9, 0.3, "AUTRES EXEMPLES", 9, GREEN, True)
add_table(s, 0.6, 5.7, 11.9, 1.0, ["Montant de la course", "Commission 15 %", "Gain net 85 %", "Commission 20 %", "Gain net 80 %"], [
    ["5 000 CDF", "750 CDF", "4 250 CDF", "1 000 CDF", "4 000 CDF"],
    ["20 000 CDF", "3 000 CDF", "17 000 CDF", "4 000 CDF", "16 000 CDF"],
], col_widths=[2.5, 2.2, 2.2, 2.2, 2.2], font_size=9)

# 27. Historique et gains
page = 27
s = add_slide()
add_header(s, "03 • Application", "Historique et gains", "Suivez votre activité et vérifiez vos montants.", page)
add_phone(s, SHOTS / "earnings.png", 0.75, 1.95, 3.3, 4.95)
add_text(s, 4.45, 1.95, 8.1, 0.3, "CE QUE VOUS POUVEZ CONSULTER", 9, GREEN, True)
add_bullets(s, 4.45, 2.4, 8.0, 3.3, [
    "Aujourd’hui, cette semaine et ce mois.",
    "Total brut, net après commission et commission.",
    "Nombre de courses et détail de chaque course.",
    "Gains par course et historique des paiements.",
], size=11.5, gap=0.55)
add_note(s, 4.45, 4.95, 8.0, 1.0, "BON RÉFLEXE", "Consultez vos gains chaque jour. Si un montant vous semble incorrect, notez la course et contactez le support avec l’identifiant.", YELLOW)
add_text(s, 4.45, 6.2, 8.0, 0.4, "Les gains sont calculés après commission : 15 % instantané, 20 % réservation.", 9.5, GRAY_TEXT)

# 28. Réservations
page = 28
s = add_slide()
add_header(s, "03 • Application", "Réservations programmées", "Une réservation acceptée est un engagement.", page)
add_phone(s, SHOTS / "scheduled.png", 0.75, 1.95, 3.3, 4.95)
add_step(s, 4.45, 2.0, 1, "Consulter", "Les réservations proposées par l’admin apparaissent dans « Mes réservations ».", GREEN)
add_step(s, 4.45, 3.0, 2, "Accepter", "Vérifiez la date, l’heure, le lieu et le prix avant d’accepter.", BLUE)
add_step(s, 4.45, 4.0, 3, "Honorer", "Arrivez à l’heure. En cas d’empêchement, prévenez immédiatement le support.", YELLOW)
add_step(s, 4.45, 5.0, 4, "Clôturer", "La réservation suit le même parcours qu’une course normale.", GREEN)
add_note(s, 4.45, 6.0, 8.0, 0.55, "ENGAGEMENT", "Une annulation tardive ou un no-show peut réduire votre accès aux réservations.", RED, RED_LIGHT)

# 29. Profil / paramètres
page = 29
s = add_slide()
add_header(s, "03 • Application", "Profil, véhicule et paramètres", "Gardez vos informations à jour et conformes.", page)
add_phone(s, SHOTS / "settings.png", 0.75, 1.95, 3.3, 4.95)
add_text(s, 4.45, 1.95, 8.1, 0.3, "À VÉRIFIER RÉGULIÈREMENT", 9, GREEN, True)
add_bullets(s, 4.45, 2.4, 8.0, 3.6, [
    "Nom, email et téléphone corrects.",
    "Photo de profil réelle et récente.",
    "Véhicule, plaque, couleur et catégorie exacts.",
    "Documents valides (permis, assurance, carte grise).",
    "Notifications, son et langue selon vos préférences.",
], size=11.5, gap=0.55)
add_note(s, 4.45, 5.3, 8.0, 0.85, "VALIDATION", "Toute modification de photo ou de document peut déclencher une nouvelle vérification au bureau avant reprise des courses.", YELLOW)
add_text(s, 4.45, 6.3, 8.0, 0.4, "Paramètres avancés : rayon d’acceptation (5 km) et heures de travail.", 9.5, GRAY_TEXT)

# 30. Section 4
page = 30
s = add_slide(NAVY)
add_section(s, "04", "Sécurité, qualité & support", "Les réflexes qui protègent votre vie, votre revenu et l’image de SmartCabb.")
add_text(s, 0.8, 6.85, 3, 0.25, "Manuel de formation • 2026", 8, RGBColor(0x93, 0xA8, 0xBC))

# 31. SOS / incidents
page = 31
s = add_slide()
add_header(s, "04 • Sécurité", "SOS et gestion des incidents", "Danger immédiat : SOS. Problème technique : incident.", page)
add_rect(s, 0.6, 1.95, 5.8, 2.2, RED, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 0.9, 2.1, 5.2, 0.3, "SOS — DANGER IMMÉDIAT", 9, WHITE, True)
add_text(s, 0.9, 2.45, 5.2, 0.6, "Agression, accident, menace, personne en danger.", 16, WHITE, True)
add_text(s, 0.9, 3.15, 5.2, 0.7, "Appuyez sur SOS. SmartCabb reçoit votre position, la course et votre numéro. Le support vous appelle.", 9.5, RGBColor(0xFF, 0xE5, 0xE1), line_spacing=1.1)
add_rect(s, 0.6, 4.35, 5.8, 2.1, YELLOW_LIGHT, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 0.9, 4.5, 5.2, 0.3, "INCIDENT — PROBLÈME TECHNIQUE", 9, YELLOW_DARK, True)
add_text(s, 0.9, 4.85, 5.2, 0.6, "Panne, crevaison, autre incident", 14, NAVY, True)
add_text(s, 0.9, 5.45, 5.2, 0.7, "Signalez-le dans l’application. SmartCabb est prévenu et vous recontacte.", 9.5, GRAY_TEXT, line_spacing=1.1)
add_text(s, 6.9, 1.95, 5.8, 0.3, "LES BONS RÉFLEXES", 9, GREEN, True)
add_step(s, 6.9, 2.35, 1, "Se mettre en sécurité", "Arrêtez-vous si possible, mettez les passagers à l’écart.", GREEN, 5.2)
add_step(s, 6.9, 3.15, 2, "Alerter", "SOS ou incident, puis support téléphonique si nécessaire.", BLUE, 5.2)
add_step(s, 6.9, 3.95, 3, "Répondre au support", "Donnez les faits, le lieu et l’état des personnes.", YELLOW, 5.2)
add_step(s, 6.9, 4.75, 4, "Documenter", "Notez l’heure, les témoins et les échanges.", GREEN, 5.2)
add_note(s, 6.9, 5.65, 5.8, 0.65, "INTERDIT", "Ne testez jamais le SOS en dehors d’une vraie urgence. Un faux signal mobilise les équipes et peut bloquer votre compte.", RED, RED_LIGHT)

# 32. Conflits
page = 32
s = add_slide()
add_header(s, "04 • Qualité", "Gérer les situations difficiles", "Rester calme, écouter, vérifier, escalader.", page)
rows = [
    ["Le client conteste le prix", "Vérifier tarif, catégorie, durée et suppléments."],
    ["Le chauffeur refuse la destination", "Vérifier la destination et les conditions de la course."],
    ["Désaccord sur le temps d’attente", "Vérifier l’heure d’arrivée et le début de l’attente facturable."],
    ["Manque de respect", "Rester calme, ne pas répondre à la provocation, contacter le support."],
    ["Le chauffeur prend un autre itinéraire", "Vérifier le GPS et demander la justification."],
    ["Le client refuse de payer", "Vérifier le montant dû et les conditions de paiement."],
    ["Objet perdu", "Enregistrer la réclamation et organiser la vérification."],
    ["Accident ou incident de sécurité", "Priorité à la sécurité et activation de la procédure d’incident."],
    ["Comportement dangereux", "Interrompre si nécessaire et escalader vers le responsable."],
    ["Conflit sur une course de nuit", "Vérifier catégorie, horaire et supplément Zone B."],
]
add_table(s, 0.6, 1.95, 11.9, 4.65, ["Situation", "Réaction attendue"], rows, col_widths=[4.5, 7.4], font_size=8.7)
add_text(s, 0.6, 6.75, 11.9, 0.3, "Si le conflit dégénère : sécurité des personnes d’abord, puis support SmartCabb et forces de l’ordre si nécessaire.", 9, GRAY_TEXT)

# 33. Qualité / conduite
page = 33
s = add_slide()
add_header(s, "04 • Qualité", "Qualité de service et conduite professionnelle", "Chaque course compte pour votre note et votre accès aux réservations.", page)
add_rect(s, 0.6, 1.95, 5.8, 4.55, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 0.9, 2.15, 5.2, 0.3, "CE QUI EST ÉVALUÉ", 9, GREEN, True)
add_bullets(s, 0.9, 2.55, 5.2, 3.6, [
    "Ponctualité et respect de l’heure.",
    "Propreté du véhicule et confort.",
    "Politesse et communication.",
    "Conduite sûre et respect du code.",
    "Respect de la destination et du prix.",
], size=10.5, gap=0.55)
add_rect(s, 6.8, 1.95, 5.9, 4.55, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 7.1, 2.15, 5.3, 0.3, "CODE DE CONDUITE", 9, BLUE, True)
add_bullets(s, 7.1, 2.55, 5.3, 3.6, [
    "Tenue propre et professionnelle.",
    "Pas de tabac, alcool ou drogue.",
    "Téléphone en mains libres uniquement.",
    "Musique uniquement avec l’accord du client.",
    "Confidentialité des trajets et des données.",
    "Aucune discrimination, aucun harcèlement.",
], size=10.5, gap=0.5, bullet_color=BLUE)
add_note(s, 0.6, 6.6, 11.9, 0.45, "IMPACT", "Une bonne note améliore votre visibilité et votre accès aux réservations. Une mauvaise note peut entraîner un accompagnement ou une suspension.", YELLOW)

# 34. Dépannage
page = 34
s = add_slide()
add_header(s, "04 • Support", "Pannes et dépannage", "Les vérifications simples avant d’appeler le support.", page)
troubles = [
    ("L’application ne s’ouvre pas", "Redémarrez le téléphone, vérifiez l’espace libre, mettez à jour l’app."),
    ("Je ne reçois pas de courses", "Vérifiez EN LIGNE, le crédit, le GPS, les notifications et le son."),
    ("Pas de sonnerie", "Volume multimédia, mode silencieux, autorisation notifications."),
    ("GPS instable", "Activez la localisation « Tout le temps », sortez à l’air libre."),
    ("Paiement non reçu", "Vérifiez le mode, le montant et la confirmation ; contactez le support."),
    ("Connexion impossible", "Vérifiez le numéro, le mot de passe, la connexion internet."),
]
for idx, (title, body) in enumerate(troubles):
    col = idx % 2
    row = idx // 2
    add_icon_card(s, 0.6 + col * 6.05, 1.95 + row * 1.35, 5.8, 1.18, "!", title, body, RED if idx % 2 == 0 else BLUE)
add_note(s, 0.6, 6.15, 11.9, 0.55, "AVANT DE DÉSINSTALLER", "Notez votre numéro et contactez le support. La désinstallation ne règle pas un problème de compte ou de réseau.", YELLOW)

# 35. Check-list
page = 35
s = add_slide()
add_header(s, "04 • Support", "Check-list avant la route", "À faire chaque jour avant de vous mettre en ligne.", page)
checks_left = [
    "Documents valides (permis, assurance, carte grise).",
    "Véhicule propre, pneus et feux vérifiés.",
    "Application à jour et connectée.",
    "GPS activé et position correcte.",
    "Notifications et son activés.",
]
checks_right = [
    "Batterie chargée + chargeur.",
    "Connexion internet stable.",
    "Crédit suffisant pour la catégorie.",
    "Espèces / moyen de paiement prêt.",
    "Numéros d’urgence et support enregistrés.",
]
for idx, item in enumerate(checks_left):
    y = 2.0 + idx * 0.78
    add_rect(s, 0.6, y, 0.22, 0.22, WHITE, GREEN, 0.03, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_text(s, 1.0, y - 0.03, 4.9, 0.45, item, 10.5, NAVY)
for idx, item in enumerate(checks_right):
    y = 2.0 + idx * 0.78
    add_rect(s, 6.9, y, 0.22, 0.22, WHITE, BLUE, 0.03, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_text(s, 7.3, y - 0.03, 4.9, 0.45, item, 10.5, NAVY)
add_note(s, 0.6, 6.2, 11.9, 0.55, "RÈGLE D’OR", "Un doute = une vérification. Mieux vaut perdre 2 minutes que rater une course ou rouler sans sécurité.", GREEN, GREEN_LIGHT)

# 36. Support
page = 36
s = add_slide()
add_header(s, "04 • Support", "Support et contacts", "Nous sommes joignables 24h/24 et 7j/7.", page)
add_rect(s, 0.6, 1.95, 5.8, 4.55, NAVY, radius=0.06, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_text(s, 0.9, 2.15, 5.2, 0.3, "SMARTCABB", 9, YELLOW, True)
add_text(s, 0.9, 2.5, 5.2, 0.6, "Besoin d’aide ?", 24, WHITE, True)
add_text(s, 0.9, 3.15, 5.2, 0.35, "Téléphone / WhatsApp", 9, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 0.9, 3.45, 5.2, 0.4, "+243 960 624 008", 18, WHITE, True)
add_text(s, 0.9, 4.05, 5.2, 0.35, "Email", 9, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 0.9, 4.35, 5.2, 0.35, "admin@smartcabb.com", 12, WHITE, True)
add_text(s, 0.9, 4.9, 5.2, 0.35, "Adresse", 9, RGBColor(0xC9, 0xD5, 0xE0))
add_text(s, 0.9, 5.2, 5.2, 0.7, "63, Avenue Colonel MONDJIBA\nC/ Ngaliema, Kinshasa, RDC", 11, WHITE, True, line_spacing=1.1)
add_text(s, 6.9, 1.95, 5.8, 0.3, "AVANT D’APPELER", 9, GREEN, True)
add_bullets(s, 6.9, 2.4, 5.8, 3.4, [
    "Vérifiez que l’application est à jour.",
    "Notez l’identifiant de la course si possible.",
    "Précisez le problème, l’heure et le message affiché.",
    "Ne partagez jamais votre mot de passe.",
    "En cas d’urgence, appelez immédiatement.",
], size=11, gap=0.55)
add_note(s, 6.9, 5.55, 5.8, 0.75, "URGENCE", "Danger immédiat : utilisez le bouton SOS de l’application, puis appelez le support.", RED, RED_LIGHT)

# 37. Quiz
page = 37
s = add_slide()
add_header(s, "Évaluation", "Quiz de validation", "8 questions pour vérifier les acquis.", page)
questions = [
    "1. Quelle est la commission d’une course instantanée ?",
    "2. Quelle est la commission d’une réservation ?",
    "3. Quel est le crédit minimum pour un Standard ?",
    "4. Combien de chiffres contient le code de confirmation ?",
    "5. Combien de minutes d’attente gratuites à l’arrivée ?",
    "6. Combien de secondes pour répondre à une course ?",
    "7. Que faire en cas de danger immédiat ?",
    "8. Quels documents sont obligatoires ?",
]
for idx, q in enumerate(questions):
    col = idx % 2
    row = idx // 2
    x = 0.6 + col * 6.05
    y = 1.95 + row * 1.12
    add_rect(s, x, y, 5.7, 0.92, WHITE, GRAY_LINE, 0.06, MSO_SHAPE.ROUNDED_RECTANGLE)
    add_text(s, x + 0.2, y + 0.14, 5.3, 0.45, q, 10.5, NAVY, True, line_spacing=1.0)
    add_rect(s, x + 0.2, y + 0.7, 5.3, 0.008, GRAY_LINE)
add_note(s, 0.6, 6.35, 11.9, 0.5, "CONSIGNE", "Répondez sans regarder le manuel. La correction est sur la page suivante.", YELLOW)

# 38. Corrigé
page = 38
s = add_slide()
add_header(s, "Évaluation", "Corrigé du quiz", "Vérifiez vos réponses et révisez les points manqués.", page)
answers = [
    ("1", "15 %", "Course instantanée : vous gardez 85 %."),
    ("2", "20 %", "Réservation : vous gardez 80 %."),
    ("3", "2 520 CDF", "Minimum Standard ; Confort 4 200 CDF ; Business 67 200 CDF."),
    ("4", "4 chiffres", "Code demandé au passager avant le démarrage."),
    ("5", "3 minutes", "Attente gratuite à l’arrivée."),
    ("6", "30 secondes", "Après la notification, la course est proposée 30 s."),
    ("7", "SOS", "Puis se mettre en sécurité et répondre au support."),
    ("8", "Permis, carte rose, assurance, carte grise", "À déposer au bureau pour validation."),
]
for idx, (num, answer, detail) in enumerate(answers):
    col = idx % 2
    row = idx // 2
    x = 0.6 + col * 6.05
    y = 1.95 + row * 1.2
    add_circle(s, x, y, 0.36, GREEN if idx % 2 == 0 else BLUE, num, size=8)
    add_text(s, x + 0.5, y - 0.02, 5.2, 0.28, answer, 11.5, NAVY, True)
    add_text(s, x + 0.5, y + 0.27, 5.2, 0.55, detail, 9, GRAY_TEXT, line_spacing=1.0)

# 39. Engagement
page = 39
s = add_slide(NAVY)
add_text(s, 0.8, 0.9, 4, 0.3, "SMARTCABB", 11, WHITE, True)
add_text(s, 0.8, 1.65, 11.8, 0.7, "Mon engagement de chauffeur", 30, WHITE, True)
add_rect(s, 0.85, 2.35, 0.85, 0.06, YELLOW)
commitments = [
    "Je respecte le code de la route et la sécurité des personnes.",
    "Je traite chaque passager avec respect, politesse et discrétion.",
    "Je maintiens mon véhicule propre, sûr et conforme.",
    "Je respecte les prix, la commission et les règles SmartCabb.",
    "Je protège les données personnelles et la confidentialité.",
]
for idx, item in enumerate(commitments):
    y = 2.75 + idx * 0.65
    add_circle(s, 0.9, y, 0.3, GREEN, "✓", size=9)
    add_text(s, 1.35, y - 0.02, 10.8, 0.4, item, 11.5, RGBColor(0xD9, 0xE2, 0xEA))
add_text(s, 0.8, 6.2, 4, 0.3, "Nom : ______________________________", 10, WHITE)
add_text(s, 5.4, 6.2, 3, 0.3, "Date : __________________", 10, WHITE)
add_text(s, 8.6, 6.2, 3.5, 0.3, "Signature : __________________", 10, WHITE)

# 40. Closing
page = 40
s = add_slide(NAVY)
add_rect(s, 11.2, 0.55, 1.35, 1.35, WHITE, radius=0.16, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
add_image_fit(s, ASSETS / "image1.jpeg", 11.33, 0.68, 1.09, 1.09)
add_text(s, 0.8, 1.7, 10.5, 0.6, "Merci.", 54, WHITE, True)
add_text(s, 0.8, 2.5, 10.5, 0.8, "Bienvenue dans l’équipe SmartCabb.", 24, YELLOW, True)
add_text(s, 0.8, 3.5, 9.5, 1.2, "Un transport intelligent commence par un chauffeur professionnel. Votre sécurité, votre ponctualité et votre sourire font la différence.", 13, RGBColor(0xD9, 0xE2, 0xEA), line_spacing=1.25)
add_text(s, 0.8, 5.2, 4, 0.3, "SUPPORT", 9, GREEN, True)
add_text(s, 0.8, 5.5, 5, 0.35, "+243 960 624 008", 16, WHITE, True)
add_text(s, 0.8, 5.95, 5, 0.3, "admin@smartcabb.com", 10.5, RGBColor(0xD9, 0xE2, 0xEA))
add_text(s, 0.8, 6.55, 8, 0.3, "smartcabb.com • 63, Avenue Colonel MONDJIBA, C/ Ngaliema, Kinshasa", 8.5, RGBColor(0x93, 0xA8, 0xBC))
add_text(s, 10.5, 6.55, 2.2, 0.3, "Ride Smart, Live Smart", 8.5, YELLOW, True, PP_ALIGN.RIGHT)

out = OUT_DIR / "SMARTCABB_Manuel_de_Formation_Chauffeurs_2026.pptx"
prs.save(out)
print(f"✅ PPTX généré : {out}")
print(f"Slides : {len(prs.slides)}")


