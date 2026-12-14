#!/usr/bin/env python3
"""og-image.png（1200x630）を生成元テキストから再生成する（判定64 #1100）。

文言の正本は scripts/og-image-source.txt（4行: 名称・主文・副文・補足）。
件数・版数は入れない（陳腐化防止）。日本語主文で描く。
前提: Pillow と日本語フォント（Noto Sans/Serif CJK 等）。
使い方: python3 scripts/make-og-image.py
"""
import hashlib
import os
import pathlib
import sys
import tempfile

# 引数検査はPillow導入前でも使い方を表示できるよう先に行う（判定70）。
if len(sys.argv) > 1:
    sys.exit("使い方: python3 scripts/make-og-image.py（引数はありません）")

try:
    from PIL import Image, ImageDraw, ImageFont
    from PIL.PngImagePlugin import PngInfo
except ImportError:
    sys.exit("Pillow が必要です: pip install Pillow")

ROOT = pathlib.Path(__file__).resolve().parent.parent
try:
    source_bytes = (ROOT / "scripts/og-image-source.txt").read_bytes()
    source_text = source_bytes.decode("utf-8")
except (OSError, UnicodeDecodeError):
    sys.exit("og-image-source.txt を読めません（存在しないかUTF-8として不正です）")
lines = [ln.strip() for ln in source_text.splitlines() if ln.strip()]
if len(lines) != 4:
    sys.exit(f"og-image-source.txt は4行必要です（現在{len(lines)}行）")
name, main, sub, note = lines

# 判定70: LinuxのNoto配置だけを探すと、macOS/Windowsで日本語フォントが
# 入っていても再生成できない。各OSの標準的な日本語太字フォントも探す。
FONT_CANDIDATES = [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    # macOS（Noto導入時／標準のヒラギノ）
    "/Library/Fonts/NotoSansCJK-Bold.ttc",
    str(pathlib.Path.home() / "Library/Fonts/NotoSansCJK-Bold.ttc"),
    "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc",
    # Windows（標準の游ゴシック／メイリオ太字）
    "C:/Windows/Fonts/YuGothB.ttc",
    "C:/Windows/Fonts/meiryob.ttc",
]
font_path = next((p for p in FONT_CANDIDATES if pathlib.Path(p).is_file()), None)
if font_path is None:
    sys.exit("日本語フォント（Noto CJK／ヒラギノ／游ゴシック等）が見つかりません")


def font(size):
    try:
        return ImageFont.truetype(font_path, size)
    except OSError:
        sys.exit(f"日本語フォントを読めません: {font_path}")


# 文言がキャンバス右端（余白72px）を超える場合は、黙って切り捨てずに止める。
for text, size in [(name, 54), (main, 60), (sub, 36), (note, 40)]:
    width = ImageDraw.Draw(Image.new("RGB", (1, 1))).textlength(text, font=font(size))
    if 72 + width > 1200 - 72:
        sys.exit(f"OG文言が長すぎます（{size}pxで幅{width:.0f}px）: {text}")

img = Image.new("RGB", (1200, 630), (17, 20, 24))
d = ImageDraw.Draw(img)
d.rectangle([0, 0, 1200, 14], fill=(46, 160, 67))
d.text((72, 84), name, font=font(54), fill=(126, 231, 135))
d.text((72, 196), main, font=font(60), fill=(255, 255, 255))
d.text((72, 330), sub, font=font(36), fill=(201, 209, 217))
d.text((72, 448), note, font=font(40), fill=(201, 209, 217))
# 判定70: 保存途中で失敗しても既存のog-image.pngを壊さないよう、
# 同じディレクトリの一時ファイルへ書いてから置き換える。
with tempfile.NamedTemporaryFile(
    dir=ROOT, prefix=".og-image-", suffix=".tmp.png", delete=False
) as tmp:
    tmp_path = pathlib.Path(tmp.name)
try:
    # 判定77 #1649: 生成元テキストのハッシュをPNGテキストチャンクへ
    # 埋め込み、check-docs が生成元とのずれを機械照合できるようにする。
    pnginfo = PngInfo()
    pnginfo.add_text(
        "base-mcp-jp:og-source-sha256",
        hashlib.sha256(source_bytes).hexdigest(),
    )
    img.save(tmp_path, pnginfo=pnginfo)
    # 判定76: NamedTemporaryFile は0600で作るため、そのまま置き換えると
    # 公開画像 og-image.png が所有者だけ読めるmodeになっていた。
    # 配布・Pages公開物として0644へ正規化してから置き換える。
    try:
        os.chmod(tmp_path, 0o644)
    except OSError:
        pass  # Windows等でmode概念が無い環境では保存自体を優先する
    os.replace(tmp_path, ROOT / "og-image.png")
except OSError:
    sys.exit("og-image.png を保存できませんでした")
finally:
    tmp_path.unlink(missing_ok=True)
print(f"og-image.png を再生成しました（1200x630、生成元: scripts/og-image-source.txt）")
