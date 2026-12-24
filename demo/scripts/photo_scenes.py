"""進料到試壓與各工種的合成示意圖：一張圖只畫一件事，讓報告照片看得懂。"""

import io
import math

from PIL import Image, ImageDraw

STEEL = (150, 160, 168)
DARK = (70, 80, 88)
RUST = (168, 84, 36)
GREEN = (46, 125, 80)
RED = (183, 59, 48)
WHITE = (255, 255, 255)
INK = (20, 30, 40)
BOARD = (232, 234, 230)
CORE = (206, 178, 92)
WALL = (196, 202, 204)


def _base(label: str) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    image = Image.new("RGB", (1200, 800), (206, 212, 214))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 610, 1200, 800), fill=(176, 172, 164))
    draw.rectangle((30, 30, 760, 110), fill=WHITE)
    draw.text((50, 48), f"DEMO - {label}", fill=(20, 30, 40), font_size=38)
    return image, draw


def _stack(draw, rust: int = 0, cover: bool = False) -> None:
    index = 0
    for row in range(4):
        for col in range(9 - row):
            x = 210 + col * 88 + row * 44
            y = 520 - row * 76
            draw.ellipse(
                (x, y, x + 84, y + 84), fill=STEEL, outline=DARK, width=4
            )
            fill = RUST if index < rust else (60, 64, 68)
            draw.ellipse((x + 16, y + 16, x + 68, y + 68), fill=fill)
            index += 1
    for x in (240, 560, 880):
        draw.rectangle((x, 604, x + 90, 650), fill=(140, 100, 60))
    if cover:
        draw.polygon(
            ((180, 300), (600, 190), (1040, 300), (1040, 380), (180, 380)),
            fill=(58, 104, 150),
        )
        draw.rectangle(
            (900, 400, 1130, 500), fill=WHITE, outline=GREEN, width=8
        )
        draw.text((925, 428), "DN50 OK", fill=GREEN, font_size=40)


def _caliper(draw, value: str) -> None:
    draw.ellipse((180, 260, 560, 640), fill=STEEL, outline=DARK, width=8)
    draw.ellipse(
        (230, 310, 510, 590), fill=(206, 212, 214), outline=DARK, width=4
    )
    draw.rectangle((140, 200, 1060, 246), fill=DARK)
    draw.rectangle((140, 200, 178, 640), fill=DARK)
    draw.rectangle((562, 200, 600, 640), fill=DARK)
    draw.rectangle(
        (640, 270, 1060, 420), fill=(214, 226, 206), outline=DARK, width=8
    )
    draw.text((670, 304), value, fill=(20, 30, 40), font_size=76)


def _caliper_wall(draw, value: str) -> None:
    """量壁厚：卡尺一爪伸進管內、一爪在管外，只夾住管壁。"""
    draw.ellipse((180, 260, 560, 640), fill=STEEL, outline=DARK, width=8)
    draw.ellipse(
        (230, 310, 510, 590), fill=(206, 212, 214), outline=DARK, width=4
    )
    draw.rectangle((470, 200, 1060, 246), fill=DARK)
    # 內爪貼著管內壁，外爪貼著管外壁，兩爪之間只有管壁。
    draw.rectangle((470, 200, 510, 520), fill=DARK)
    draw.rectangle((562, 200, 600, 640), fill=DARK)
    draw.rectangle(
        (640, 270, 1060, 420), fill=(214, 226, 206), outline=DARK, width=8
    )
    draw.text((670, 304), value, fill=(20, 30, 40), font_size=76)


def _gauge(draw, value: str, clock: str) -> None:
    draw.rectangle((100, 640, 1100, 710), fill=STEEL, outline=DARK, width=4)
    # 校正標籤與表號：試壓前準備要拍到這兩樣。
    draw.rectangle((110, 520, 280, 610), fill=WHITE, outline=GREEN, width=5)
    draw.text((124, 530), "PG-01", fill=(20, 30, 40), font_size=34)
    draw.text((124, 568), "CAL OK", fill=GREEN, font_size=30)
    draw.rectangle((470, 560, 530, 640), fill=DARK)
    draw.ellipse((290, 150, 710, 570), fill=WHITE, outline=DARK, width=14)
    draw.arc((340, 200, 660, 520), 135, 405, fill=DARK, width=8)
    draw.line((500, 360, 610, 250), fill=RED, width=12)
    draw.text((395, 420), value, fill=(20, 30, 40), font_size=48)
    draw.rectangle((790, 230, 1090, 350), fill=(30, 36, 40))
    draw.text((840, 252), clock, fill=(120, 230, 150), font_size=72)


def _pipe_run(draw) -> None:
    draw.rectangle((0, 330, 1200, 410), fill=STEEL, outline=DARK, width=4)
    for x in (300, 820):
        draw.rectangle(
            (x, 312, x + 90, 428), fill=(120, 130, 138), outline=DARK, width=4
        )


def _tag(draw, box, text, color=GREEN, size=48):
    draw.rectangle(box, fill=WHITE, outline=color, width=8)
    draw.text((box[0] + 24, box[1] + 18), text, fill=color, font_size=size)


def _note(draw, lines):
    """左側的出貨單或標籤，文字與任務結果一致。"""
    draw.rectangle((70, 150, 400, 330), fill=WHITE, outline=DARK, width=4)
    for i, line in enumerate(lines):
        draw.text((92, 168 + i * 50), line, fill=INK, font_size=38)


def _boards(draw, count=8, dent=False):
    for i in range(count):
        y = 560 - i * 34
        draw.rectangle(
            (440, y, 1080, y + 30), fill=BOARD, outline=DARK, width=3
        )
        draw.rectangle((440, y + 8, 1080, y + 22), fill=CORE)
    if dent:
        top = 560 - (count - 1) * 34
        draw.polygon(((440, top), (510, top), (440, top + 64)), fill=RED)
        draw.ellipse((410, top - 34, 540, top + 96), outline=RED, width=8)
    for x in (480, 740, 1000):
        draw.rectangle((x, 592, x + 60, 640), fill=(140, 100, 60))


def _ruler(draw, x0, x1, y, label):
    draw.rectangle(
        (x0, y, x1, y + 44), fill=(240, 208, 70), outline=DARK, width=3
    )
    for i, x in enumerate(range(x0, x1, 30)):
        draw.line((x, y, x, y + (26 if i % 5 == 0 else 14)), fill=INK, width=3)
    draw.rectangle(
        (x0, y - 96, x0 + 330, y - 18),
        fill=(214, 226, 206),
        outline=DARK,
        width=5,
    )
    draw.text((x0 + 20, y - 84), label, fill=INK, font_size=50)


def _riser(draw, bracket=True):
    draw.rectangle((0, 110, 1200, 800), fill=WALL)
    for x, text in ((330, "SUP"), (620, "RET")):
        draw.rectangle(
            (x, 110, x + 120, 800), fill=STEEL, outline=DARK, width=5
        )
        draw.rectangle((x + 10, 200, x + 110, 262), fill=WHITE)
        draw.text((x + 20, 208), text, fill=INK, font_size=40)
    if bracket:
        for y in (330, 620):
            draw.rectangle(
                (230, y, 850, y + 34),
                fill=(120, 96, 60),
                outline=DARK,
                width=3,
            )


def _bolts(draw):
    draw.rectangle((160, 300, 900, 420), fill=STEEL, outline=DARK, width=5)
    for i in range(6):
        x = 200 + i * 118
        draw.regular_polygon(
            (x + 40, 358, 40), 6, fill=(150, 150, 150), outline=DARK
        )
        draw.line((x + 40, 324, x + 40, 414), fill=RED, width=8)


def _recorder(draw, value, clock, temp=""):
    draw.rectangle(
        (130, 150, 720, 740), fill=(228, 230, 232), outline=DARK, width=8
    )
    draw.ellipse((210, 250, 640, 680), fill=WHITE, outline=DARK, width=4)
    for r in (60, 110, 160):
        draw.ellipse(
            (425 - r, 465 - r, 425 + r, 465 + r),
            outline=(170, 180, 186),
            width=2,
        )
    draw.arc((285, 325, 565, 605), 200, 520, fill=RED, width=7)
    # 指針依讀值畫：0 在刻度弧起點（200 度），滿刻度 10 在終點（520 度）。
    # 讀值是歸零時指針也要回到起點，不能停在高壓的位置。
    angle = math.radians(200 + min(float(value) / 10, 1) * 320)
    draw.line(
        (
            425,
            465,
            425 + 200 * math.cos(angle),
            465 + 200 * math.sin(angle),
        ),
        fill=INK,
        width=8,
    )
    draw.rectangle((170, 170, 400, 240), fill=INK)
    draw.text((190, 180), value, fill=(255, 120, 90), font_size=48)
    if clock:
        draw.rectangle((780, 200, 1110, 310), fill=INK)
        draw.text((806, 224), clock, fill=(120, 230, 150), font_size=52)
    draw.text((780, 330), f"kgf/cm2   {temp}", fill=INK, font_size=40)


TRADE_LABELS = {
    "board_stack": "BOARD DELIVERY SH-11",
    "board_section": "CORE AND LOT",
    "board_thickness": "THICKNESS 101 mm",
    "board_length": "LENGTH 3002 mm",
    "board_dent": "DENTED CORNER 2 PCS",
    "board_ok": "REPLACED 2 PCS OK",
    "board_storage": "STORED FLAT",
    "riser_lot": "LOT NO. ON PIPE",
    "riser_view": "RISERS IN SHAFT",
    "support_far": "SUPPORT SPACING 3.6 m",
    "support_added": "SUPPORT ADDED 1.8 m",
    "bolt_ok": "BOLTS CHECKED",
    "pad_ok": "PAD AND CLAMPS",
    "weld_pore": "WELD W-03 POROSITY",
    "paint_ok": "SUPPORT PAINTED",
    "test_area": "TEST AREA CLOSED",
    "blind_flange": "BLIND FLANGE",
    "recorder_label": "CALIBRATION LABEL",
    "relief_valve": "RELIEF VALVE SET 7.2",
    "recorder_low": "LOW PRESSURE CHECK",
    "recorder_start": "TEST START",
    "recorder_mid": "TEST IN PROGRESS",
    "recorder_end": "TEST END",
    "recorder_zero": "PRESSURE RELEASED",
    "soap_test": "SOAP TEST NO LEAK",
}


RECORDER = {
    "recorder_low": ("1.0", "12/22 08:10"),
    "recorder_start": ("6.70", "12/22 09:00", "26 C"),
    "recorder_mid": ("6.65", "12/22 21:00", "24 C"),
    "recorder_end": ("6.58", "12/23 10:00", "22 C"),
    "recorder_zero": ("0.00", "12/23 11:30"),
}


def _draw_trade_scene(draw, scene: str) -> None:
    """在底圖上畫指定情境；名稱不認得時由呼叫端的 TRADE_LABELS 先擋下。"""
    if scene == "board_stack":
        _boards(draw)
        _note(draw, ("SH-11", "W1", "40 PCS"))
    elif scene == "board_section":
        draw.rectangle((180, 240, 980, 460), fill=BOARD, outline=DARK, width=6)
        draw.rectangle((180, 272, 980, 428), fill=CORE)
        for x in range(200, 970, 26):
            draw.line((x, 280, x + 14, 420), fill=(170, 140, 60), width=3)
        _tag(draw, (180, 500, 560, 590), "LOT-W1", DARK)
    elif scene == "board_thickness":
        draw.rectangle((420, 200, 640, 700), fill=CORE, outline=DARK, width=4)
        draw.rectangle((420, 200, 446, 700), fill=BOARD, outline=DARK, width=3)
        draw.rectangle((614, 200, 640, 700), fill=BOARD, outline=DARK, width=3)
        _ruler(draw, 420, 640, 330, "101 mm")
    elif scene == "board_length":
        draw.rectangle(
            (100, 430, 1100, 560), fill=BOARD, outline=DARK, width=5
        )
        _ruler(draw, 100, 1100, 360, "3002 mm")
    elif scene == "board_dent":
        _boards(draw, dent=True)
        _tag(draw, (80, 180, 400, 280), "REJECTED", RED)
    elif scene == "board_ok":
        _boards(draw, count=2)
        _tag(draw, (120, 220, 320, 320), "OK")
    elif scene == "board_storage":
        _boards(draw)
        draw.polygon(
            ((420, 300), (760, 210), (1100, 300), (1100, 340), (420, 340)),
            fill=(58, 104, 150),
        )
        _tag(draw, (90, 260, 380, 360), "W1 OK")
    elif scene == "riser_view":
        _riser(draw)
        for x, up in ((390, True), (680, False)):
            tip, tail = (300, 480) if up else (560, 380)
            draw.line((x, tail, x, tip), fill=RED, width=10)
            d = 24 if up else -24
            draw.polygon(
                ((x - 20, tip + d), (x + 20, tip + d), (x, tip - d)), fill=RED
            )
    elif scene == "riser_lot":
        _riser(draw, bracket=False)
        draw.rectangle((320, 420, 560, 500), fill=WHITE, outline=DARK, width=4)
        draw.text((344, 434), "LOT-P1", fill=INK, font_size=46)
    elif scene in ("support_far", "support_added"):
        _riser(draw)
        if scene == "support_added":
            draw.rectangle(
                (230, 475, 850, 509), fill=GREEN, outline=DARK, width=3
            )
        low = 636 if scene == "support_far" else 492
        color = RED if scene == "support_far" else GREEN
        draw.line((190, 348, 190, low), fill=color, width=8)
        for y in (348, low):
            draw.line((160, y, 230, y), fill=color, width=8)
        label = "3.6 m" if scene == "support_far" else "1.8 m"
        draw.text((36, (348 + low) // 2 - 30), label, fill=color, font_size=52)
    elif scene == "bolt_ok":
        _bolts(draw)
        _tag(draw, (160, 480, 330, 580), "OK")
    elif scene == "pad_ok":
        draw.rectangle((140, 250, 860, 320), fill=STEEL, outline=DARK, width=5)
        for x in (200, 600):
            draw.polygon(
                ((x + 20, 320), (x + 220, 320), (x + 250, 420), (x - 10, 420)),
                fill=(40, 44, 48),
            )
        draw.rectangle(
            (140, 420, 860, 480), fill=(120, 96, 60), outline=DARK, width=4
        )
        _tag(draw, (140, 520, 310, 620), "OK")
    elif scene == "weld_pore":
        draw.rectangle(
            (100, 260, 1100, 470), fill=STEEL, outline=DARK, width=5
        )
        for y in range(262, 470, 16):
            draw.arc((540, y, 610, y + 30), 180, 360, fill=DARK, width=7)
        for x, y in ((560, 330), (584, 352), (556, 372)):
            draw.ellipse((x, y, x + 18, y + 18), fill=(20, 20, 20))
        draw.ellipse((510, 300, 650, 420), outline=RED, width=10)
        _tag(draw, (140, 130, 420, 230), "W-03", RED)
    elif scene == "paint_ok":
        draw.rectangle(
            (150, 300, 1000, 380), fill=(120, 96, 60), outline=DARK, width=5
        )
        draw.rectangle(
            (520, 380, 600, 640), fill=(120, 96, 60), outline=DARK, width=5
        )
        draw.rectangle(
            (450, 296, 670, 470), fill=(150, 156, 150), outline=DARK, width=3
        )
        _tag(draw, (150, 460, 410, 560), "PAINT")
    elif scene == "test_area":
        draw.rectangle((0, 300, 1200, 380), fill=STEEL, outline=DARK, width=4)
        for x in range(0, 1200, 120):
            draw.polygon(
                ((x, 560), (x + 60, 560), (x + 100, 610), (x + 40, 610)),
                fill=RED,
            )
        draw.rectangle((0, 556, 1200, 614), outline=DARK, width=3)
        _tag(draw, (120, 420, 620, 520), "KEEP OUT", RED, 60)
    elif scene == "recorder_label":
        _recorder(draw, "0.0", "")
        draw.rectangle(
            (780, 130, 1130, 260), fill=WHITE, outline=GREEN, width=8
        )
        draw.text((804, 146), "PG-11\n2027-09-30", fill=GREEN, font_size=40)
    elif scene in RECORDER:
        _recorder(draw, *RECORDER[scene])
    elif scene == "blind_flange":
        draw.rectangle((0, 330, 620, 430), fill=STEEL, outline=DARK, width=4)
        draw.rectangle(
            (600, 250, 650, 510), fill=(120, 130, 138), outline=DARK, width=5
        )
        draw.rectangle(
            (660, 250, 720, 510), fill=(90, 100, 110), outline=DARK, width=5
        )
        for y in (280, 460):
            draw.rectangle((580, y, 740, y + 22), fill=DARK)
        _tag(draw, (770, 230, 1130, 330), "RATED 16", DARK)
    elif scene == "relief_valve":
        draw.rectangle((0, 520, 1200, 610), fill=STEEL, outline=DARK, width=4)
        draw.rectangle(
            (420, 400, 500, 520), fill=(120, 130, 138), outline=DARK, width=5
        )
        draw.rectangle(
            (380, 230, 540, 400), fill=(178, 140, 60), outline=DARK, width=6
        )
        draw.polygon(
            ((420, 230), (500, 230), (480, 160), (440, 160)), fill=DARK
        )
        draw.rectangle(
            (540, 330, 700, 390), fill=(178, 140, 60), outline=DARK, width=5
        )
        _tag(draw, (760, 200, 1100, 300), "SET 7.2")
    elif scene == "soap_test":
        draw.rectangle((0, 330, 1200, 430), fill=STEEL, outline=DARK, width=4)
        draw.rectangle(
            (460, 300, 640, 460), fill=(120, 130, 138), outline=DARK, width=5
        )
        # 肥皂水均勻塗在接頭上、沒有鼓泡，才是合格的樣子。
        draw.rectangle(
            (448, 290, 652, 312),
            fill=(236, 244, 250),
            outline=(150, 180, 200),
            width=3,
        )
        draw.rectangle(
            (700, 210, 960, 240), fill=(140, 100, 60), outline=DARK, width=3
        )
        draw.polygon(
            ((700, 205), (700, 245), (640, 286), (620, 262)),
            fill=(250, 250, 240),
            outline=DARK,
        )
        _tag(draw, (120, 520, 460, 620), "NO LEAK")


def scene_photo(scene: str) -> bytes:
    """依情境名稱畫圖；不認得的名稱直接失敗，避免示範資料打錯字。"""
    labels = {
        "pipe_stack": "PIPE DELIVERY SH-01",
        "pipe_ok": "REPLACED PIPE 4 PCS OK",
        "certificate": "MILL CERTIFICATE",
        "valve_certificate": "VALVE CERTIFICATE",
        "pipe_rust": "RUST AT PIPE END",
        "caliper_od": "OUTER DIAMETER",
        "caliper_wall": "WALL THICKNESS",
        "storage": "STORED AND TAGGED",
        "valve_box": "VALVE DELIVERY 8 PCS",
        "valve": "GATE VALVE DN50",
        "pipe_mark": "LOT NO. ON PIPE",
        "pipe_run": "PIPE AND JOINTS",
        "hanger": "HANGER SPACING 2.2 m",
        "pipe_cap": "PIPE END CAPPED",
        "gauge_start": "PRESSURE TEST START",
        "gauge_end": "PRESSURE TEST END",
    } | TRADE_LABELS
    image, draw = _base(labels[scene])
    if scene in TRADE_LABELS:
        _draw_trade_scene(draw, scene)
    elif scene == "pipe_stack":
        _stack(draw)
        # 出貨單：圖只畫一部分管數，總數寫在出貨單與任務結果裡。
        draw.rectangle(
            (900, 130, 1150, 270), fill=WHITE, outline=DARK, width=4
        )
        draw.text((920, 146), "SH-01", fill=(20, 30, 40), font_size=44)
        for y in (210, 236):
            draw.line((920, y, 1130, y), fill=STEEL, width=6)
    elif scene == "pipe_ok":
        for i in range(4):
            x = 250 + i * 180
            draw.ellipse(
                (x, 420, x + 150, 570), fill=STEEL, outline=DARK, width=6
            )
            draw.ellipse((x + 30, 450, x + 120, 540), fill=(60, 64, 68))
        draw.rectangle(
            (860, 220, 1120, 330), fill=WHITE, outline=GREEN, width=8
        )
        draw.text((920, 240), "OK", fill=GREEN, font_size=64)
    elif scene == "pipe_rust":
        for i in range(4):
            x = 170 + i * 180
            draw.ellipse(
                (x, 400, x + 170, 570), fill=RUST, outline=DARK, width=6
            )
            draw.ellipse((x + 36, 436, x + 134, 534), fill=(50, 40, 36))
        draw.rectangle(
            (820, 190, 1150, 320), fill=WHITE, outline=RED, width=10
        )
        draw.text((850, 226), "REJECTED", fill=RED, font_size=54)
    elif scene == "certificate":
        draw.rectangle((330, 150, 870, 770), fill=WHITE, outline=DARK, width=4)
        draw.text((390, 190), "CERTIFICATE", fill=DARK, font_size=52)
        draw.text((390, 270), "LOT  LOT-A1", fill=(20, 30, 40), font_size=36)
        draw.text((390, 316), "CERT  QC-01", fill=(20, 30, 40), font_size=36)
        for y in range(390, 640, 50):
            draw.line((390, y, 810, y), fill=STEEL, width=6)
        draw.ellipse((680, 610, 810, 740), outline=RED, width=8)
    elif scene == "valve_certificate":
        # 閥件自己的證明：只印證明編號與閥件序號，不得出現鋼管批號。
        draw.rectangle((330, 150, 870, 770), fill=WHITE, outline=DARK, width=4)
        draw.text((390, 190), "CERTIFICATE", fill=DARK, font_size=52)
        draw.text((390, 270), "CERT  QC-02", fill=(20, 30, 40), font_size=36)
        draw.text((390, 316), "S/N  GV-0001", fill=(20, 30, 40), font_size=36)
        for y in range(390, 640, 50):
            draw.line((390, y, 810, y), fill=STEEL, width=6)
        draw.ellipse((680, 610, 810, 740), outline=RED, width=8)
    elif scene == "caliper_od":
        _caliper(draw, "60.2 mm")
    elif scene == "caliper_wall":
        _caliper_wall(draw, "3.7 mm")
    elif scene == "storage":
        _stack(draw, cover=True)
    elif scene == "valve_box":
        for i in range(8):
            x, y = 180 + (i % 4) * 210, 280 + (i // 4) * 170
            draw.rectangle(
                (x, y, x + 190, y + 150),
                fill=(186, 148, 100),
                outline=DARK,
                width=4,
            )
            draw.text((x + 40, y + 50), "DN50", fill=DARK, font_size=42)
    elif scene == "valve":
        draw.rectangle(
            (180, 460, 1020, 590), fill=STEEL, outline=DARK, width=6
        )
        draw.rectangle(
            (500, 260, 700, 640), fill=(80, 110, 140), outline=DARK, width=6
        )
        draw.ellipse((440, 160, 760, 250), outline=RED, width=22)
        draw.line((380, 525, 460, 525), fill=WHITE, width=12)
        draw.polygon(((460, 500), (460, 550), (490, 525)), fill=WHITE)
        # 銘牌：壓力等級與型號。
        draw.rectangle((520, 380, 680, 470), fill=WHITE, outline=DARK, width=4)
        draw.text((536, 392), "DN50", fill=(20, 30, 40), font_size=32)
        draw.text((536, 428), "PN16", fill=(20, 30, 40), font_size=32)
    elif scene in ("pipe_mark", "pipe_run", "hanger", "pipe_cap"):
        _pipe_run(draw)
        if scene == "pipe_mark":
            draw.text(
                (440, 344), "DN50  LOT-A1", fill=(20, 30, 40), font_size=40
            )
        if scene == "hanger":
            for x in (200, 960):
                draw.rectangle((x, 150, x + 24, 330), fill=DARK)
                draw.rectangle((x - 30, 410, x + 54, 436), fill=DARK)
            draw.line((212, 240, 972, 240), fill=RED, width=6)
            draw.text((520, 170), "2.2 m", fill=RED, font_size=56)
        if scene == "pipe_cap":
            draw.rectangle(
                (1000, 306, 1080, 434), fill=RED, outline=DARK, width=4
            )
            draw.rectangle((1080, 300, 1200, 440), fill=(206, 212, 214))
    elif scene == "gauge_start":
        _gauge(draw, "1.05 MPa", "10:00")
    elif scene == "gauge_end":
        _gauge(draw, "1.05 MPa", "11:00")
    output = io.BytesIO()
    image.save(output, "JPEG", quality=90)
    return output.getvalue()
