"""Check the physical order and required disclosures in the published PDF (Poppler)."""

import argparse
from pathlib import Path
import re
import subprocess


def check_preface(pdf: Path) -> None:
    extracted = subprocess.check_output(
        ["pdftotext", "-layout", "-enc", "UTF-8", "-f", "1", "-l", "12", str(pdf), "-"],
        encoding="utf-8",
    )
    pages = extracted.rstrip("\f\r\n").split("\f")
    assert len(pages) == 12, "Expected twelve physical pages through the table of contents"
    assert re.search(
        r"Корягин Сергей Андреевич\s+Collabed with Claude Code and OpenAI Codex\.", pages[0]
    ), "Both collaborators belong directly below the human author on the title page"
    for number, page in enumerate(pages[1:10], start=2):
        assert page.lstrip().startswith("Предисловие"), f"Missing preface on page {number}"
    assert "Аннотация" in pages[10] and "Для кого" in pages[10], "Expected the annotation on page 11"
    assert pages[11].lstrip().startswith("Содержание"), "Expected the contents on page 12"

    joined = re.sub(r"(?<=\w)-\s*\r?\n\s*(?=\w)", "", "\n".join(pages[1:10]))
    preface = " ".join(joined.split()).casefold()
    sequence = (
        "норберт винер", "элиза слушает", "почему я взялся за эту работу",
        "доверил бы я это сотруднику", "что читатель вправе знать об авторе",
    )
    offsets = [preface.index(section) for section in sequence]
    assert offsets == sorted(offsets), "History should precede personal reflections and attribution"
    assert "кудров" not in preface, "The general example in the preface should be independent of the city"
    for text in (
        "ответственность перед читателем за опубликованный результат несу только я",
        "обезличенная статистика", "регистрацию и успешные входы",
        "два журнала с персональными данными", "после входа и с вашего согласия",
        "в той же вкладке за текущий сеанс", "dnt или gpc", "браузер и операционная система",
        "включая уже сохранённый код", "текст новых запусков после входа в журнал визитов не добавляется",
        "успешные входы, даже при dnt или gpc", "ip-адрес", "только администратору", "до семи суток",
    ):
        assert text in preface, f"Missing disclosure in the rendered PDF: {text}"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", nargs="?", type=Path, default=Path(__file__).resolve().parents[1] / "main.pdf")
    check_preface(parser.parse_args().pdf)
    print("Verified the title, preface (pp. 2–10), annotation (p. 11) and contents (p. 12).")
