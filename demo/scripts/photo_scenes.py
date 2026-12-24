"""進料到試壓的合成示意圖：一張圖只畫一件事，讓報告照片看得懂。"""

import io

from PIL import Image, ImageDraw

STEEL = (150, 160, 168)
DARK = (70, 80, 88)
RUST = (168, 84, 36)
GREEN = (46, 125, 80)
RED = (183, 59, 48)
WHITE = (255, 255, 255)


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
    }
    image, draw = _base(labels[scene])
    if scene == "pipe_stack":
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
