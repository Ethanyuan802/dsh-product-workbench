"""Offline regression for four native scenario decks. No model or external service."""
import base64
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from pptx import Presentation

assets = Path(__file__).resolve().parents[1] / "assets"
templates = assets / "presentation-templates"
catalog = json.loads((templates / "catalog.json").read_text(encoding="utf-8"))["templates"]
engine = assets / "office_engine.py"


def invoke(data, mode):
    result = subprocess.run(
        [sys.executable, "-I", "-B", "-X", "utf8", str(engine)],
        input=json.dumps(dict(data, mode=mode, maxFileBytes=20*1024**2)).encode(),
        capture_output=True, timeout=25)
    assert result.returncode == 0, (result.stdout, result.stderr)
    return json.loads(result.stdout)


def geometry(s):
    return s.left, s.top, s.width, s.height


def run(root):
    lead = dict(type="key-message", title="试用边界", body="员工先检查公开资料的来源。", bullets=["留存原文", "逐条核对"])
    for t in catalog:
        asset = templates / t["asset"]
        src = Presentation(asset)
        path = root / t["asset"]
        title = "试用工作" + t["name"]
        # A discussion-only section may have no counterpart in the full deck.
        rows = [
            ("封面", {"title": title, "presenter":"产品部", "date":"2026年12月"}),
            ("业务现状", {"first":"甲方提供原始需求。","second":"乙方整理试用记录。"}),
            ("未填", {"not_available":""}),
            ("资源投入", {"summary":"负责人分别核对任务。","roles_r1c1":"产品","roles_r1c2":"现场确认",
                      "roles_r2c1":"研发","roles_r2c2":"记录异常","end":"本周完成交接。"}),
            ("下一步", {"decision_request":"建议根据记录决定是否扩大试用。"}),
        ]
        sections = [dict(title=name, fields=[dict(key=k, label={"summary":"职责","end":"交付","roles_r1c1":"角色",
                 "roles_r1c2":"工作"}.get(k, "说明")) for k in row],
                 missing=[k for k,v in row.items() if not v]) for name,row in rows]
        data = dict(presentationMode="discussion", templateId=t["id"], templateName=t["name"],
                    templateBase64=base64.b64encode(asset.read_bytes()).decode(), sections=sections,
                    slots=[v for _,v in rows], outputPath=str(path))
        for with_lead in (False, True):
            target = path.with_stem(path.stem+("-lead" if with_lead else ""))
            task = dict(data, outputPath=str(target))
            if with_lead:
                task["lead"] = lead
            preview = invoke(task, "previewTemplate")
            expected = [title] + (["试用边界"] if with_lead else []) + ["业务现状","资源投入","下一步"]
            assert preview["pages"] == expected, preview
            assert invoke(task, "createTemplatePresentation")["ok"]
            deck = Presentation(target)
            assert len(deck.slides) == len(expected)
            assert (deck.slide_width,deck.slide_height) == (src.slide_width,src.slide_height)
            for i,page in enumerate(deck.slides):
                shapes = {s.name:s for s in page.shapes}
                assert len({s.shape_id for s in page.shapes}) == len(page.shapes)
                assert not ({"template.topRule","template.footerRule","slot.note.rule","bullet.0.rule"} & shapes.keys())
                assert not any("{{" in getattr(s, "text", "") for s in page.shapes)
                assert shapes["slot.title"].text == expected[i]
                assert shapes["template.unicomDigitalLogo"].image.blob == src.slides[0].shapes[0].image.blob
                if not i:
                    assert "template.headerRule" not in shapes and "slot.footer.pageNumber" not in shapes
                    assert geometry(shapes["slot.title"]) == geometry(next(s for s in src.slides[0].shapes if s.name=="slot:title"))
                    assert not any("注意保密" in getattr(s,"text","") for s in page.shapes)
                    continue
                for idx,key in enumerate(["template.unicomDigitalLogo","slot.title","template.headerRule","slot.footer.pageNumber"]):
                    assert geometry(shapes[key]) == geometry(src.slides[1].shapes[idx])
                assert shapes["slot.footer.pageNumber"].text == f"{i+1:02d}"
                if expected[i] == "资源投入":
                    table = shapes["slot.table"].table
                    assert table.cell(2,1).text == "记录异常"
                    assert "负责人分别核对任务。" in shapes["slot.body.1"].text
                    assert "本周完成交接。" in shapes["slot.note"].text
                    assert shapes["slot.body.1"].top + shapes["slot.body.1"].height < shapes["slot.table"].top
                    assert shapes["slot.table"].top + shapes["slot.table"].height < shapes["slot.note"].top
                    sample = next(s.table for p in src.slides for s in p.shapes if s.has_table)
                    for r in range(2):
                        assert table.cell(r,0).fill.fore_color.rgb == sample.cell(r,0).fill.fore_color.rgb
        # The full path retains fixed pages and the exact source shape sequence.
        slots = [{f["key"]:(title if f["key"]=="title" else "") for f in page["fields"]} for page in t["slides"]]
        full = root / ("full-"+asset.name)
        invoke(dict(data, presentationMode="full", sections=[], slots=slots, outputPath=str(full)), "createTemplatePresentation")
        original = Presentation(full)
        assert [[s.name for s in p.shapes] for p in original.slides] == [[s.name for s in p.shapes] for p in src.slides]
    general = root / "general.pptx"
    invoke(dict(outputPath=str(general), deck={"slides":[lead]}), "createPresentation")
    assert {"template.topRule","template.footerRule","bullet.0.rule"} <= {s.name for s in Presentation(general).slides[0].shapes}
    print("Four native themes, with/without lead, timing/order, full decks, generic report OK")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as td:
        run(Path(td))
