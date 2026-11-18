
import base64
import io
import json
import sys
import os
import tempfile
import zipfile
from copy import copy
from pathlib import Path
from xml.dom import minidom

try:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN
    from pptx.util import Inches, Pt
except Exception as exc:
    print(json.dumps({"ok": False, "error": "python-pptx is not available: " + str(exc)}, ensure_ascii=False))
    sys.exit(3)


def layout_template_workbook(data):
    """Fit generated wide tables to one page across; never cap vertical pages."""
    namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    sheet_path = "xl/worksheets/sheet1.xml"
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        document = minidom.parseString(source.read(sheet_path))
        columns = document.getElementsByTagNameNS(namespace, "col")
        width = sum(float(column.getAttribute("width")) *
                    (int(column.getAttribute("max")) - int(column.getAttribute("min")) + 1)
                    for column in columns)
        # The existing narrow templates already fit a portrait sheet.
        if width <= 80:
            return data
        sheet = document.documentElement
        properties = document.getElementsByTagNameNS(namespace, "sheetPr")
        if properties:
            properties = properties[0]
        else:
            properties = document.createElementNS(namespace, "sheetPr")
            sheet.insertBefore(properties, sheet.firstChild)
        options = document.getElementsByTagNameNS(namespace, "pageSetUpPr")
        if options:
            options = options[0]
        else:
            options = document.createElementNS(namespace, "pageSetUpPr")
            properties.appendChild(options)
        options.setAttribute("fitToPage", "1")
        setups = document.getElementsByTagNameNS(namespace, "pageSetup")
        if setups:
            setup = setups[0]
        else:
            setup = document.createElementNS(namespace, "pageSetup")
            margins = document.getElementsByTagNameNS(namespace, "pageMargins")[0]
            sheet.insertBefore(setup, margins.nextSibling)
        setup.setAttribute("orientation", "landscape")
        # A3 keeps the widest PM tables readable; ordinary wide tables use A4.
        setup.setAttribute("paperSize", "8" if width > 160 else "9")
        setup.setAttribute("fitToWidth", "1")
        setup.setAttribute("fitToHeight", "0")
        if setup.hasAttribute("scale"):
            setup.removeAttribute("scale")
        # Do not set printArea: later user-added rows must remain printable.
        result = io.BytesIO()
        with zipfile.ZipFile(result, "w") as output:
            for entry in source.infolist():
                content = document.toxml(encoding="UTF-8") if entry.filename == sheet_path else source.read(entry.filename)
                output.writestr(entry, content)
        return result.getvalue()


def write_atomic(data, output):
    # Never overwrite an existing artifact. Publish only complete bytes.
    if len(data) > payload["maxFileBytes"]:
        raise ValueError("output size limit exceeded")
    parent = os.path.dirname(os.path.abspath(output))
    fd, temporary = tempfile.mkstemp(prefix=".workbench-office-", suffix=".tmp", dir=parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(temporary, output)
    finally:
        os.unlink(temporary)

def save_presentation(prs, output):
    buffer = io.BytesIO()
    prs.save(buffer)
    write_atomic(buffer.getvalue(), output)

def read_text(value, label, required=True):
    if value is None:
        if required:
            raise ValueError(label + " required")
        return None
    if not isinstance(value, str) or not value.strip():
        if required:
            raise ValueError(label + " required")
        return ""
    return value

def read_slide(prs, value):
    if value is None:
        return None
    if not isinstance(value, int) or value < 1 or value > len(prs.slides):
        raise ValueError("slide must be a 1-based slide number")
    return prs.slides[value - 1]

def target_slides(prs, op):
    slide = read_slide(prs, op.get("slide"))
    return list(prs.slides) if slide is None else [slide]

def replace_shape_text(shape, find, replace):
    if not getattr(shape, "has_text_frame", False):
        return 0
    count = 0
    for paragraph in shape.text_frame.paragraphs:
        replaced_in_runs = False
        for run in paragraph.runs:
            if find in run.text:
                count += run.text.count(find)
                run.text = run.text.replace(find, replace)
                replaced_in_runs = True
        if not replaced_in_runs and find in paragraph.text:
            count += paragraph.text.count(find)
            paragraph.text = paragraph.text.replace(find, replace)
    return count

def find_shape_by_name(slides, name):
    for slide in slides:
        for shape in slide.shapes:
            if getattr(shape, "name", "") == name:
                return shape
    return None

def set_shape_text(shape, text):
    if not getattr(shape, "has_text_frame", False):
        raise ValueError("shape has no text frame: " + getattr(shape, "name", "unknown"))
    shape.text = text

def resolve_layout(prs, raw):
    if raw is None:
        return prs.slide_layouts[1 if len(prs.slide_layouts) > 1 else 0]
    if isinstance(raw, int):
        if raw < 0 or raw >= len(prs.slide_layouts):
            raise ValueError("layout index out of range")
        return prs.slide_layouts[raw]
    if isinstance(raw, str) and raw.strip():
        needle = raw.strip()
        for layout in prs.slide_layouts:
            if layout.name == needle:
                return layout
        raise ValueError("layout not found: " + needle)
    raise ValueError("layout must be a number or name")

def set_first_body_placeholder(slide, text):
    for shape in slide.placeholders:
        if shape == slide.shapes.title:
            continue
        if getattr(shape, "has_text_frame", False):
            shape.text = text
            return True
    for shape in slide.shapes:
        if shape == slide.shapes.title:
            continue
        if getattr(shape, "has_text_frame", False):
            shape.text = text
            return True
    return False

REPORT_FONT = "Microsoft YaHei"

def rgb(value):
    cleaned = value.strip().lstrip("#")
    return RGBColor(int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))

def add_rect(slide, name, left, top, width, height, fill_hex, line_hex=None):
    shape = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE,
        Inches(left),
        Inches(top),
        Inches(width),
        Inches(height),
    )
    shape.name = name
    shape.fill.solid()
    shape.fill.fore_color.rgb = rgb(fill_hex)
    shape.line.color.rgb = rgb(line_hex or fill_hex)
    shape.line.width = Pt(0)
    return shape

def add_text(slide, name, left, top, width, height, text, size, color_hex="17324D", bold=False, align=None):
    box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    box.name = name
    frame = box.text_frame
    frame.clear()
    frame.word_wrap = True
    paragraph = frame.paragraphs[0]
    if align is not None:
        paragraph.alignment = align
    run = paragraph.add_run()
    run.text = str(text or "")
    run.font.name = REPORT_FONT
    run.font.size = Pt(size)
    run.font.bold = bool(bold)
    run.font.color.rgb = rgb(color_hex)
    return box

def add_report_slide(prs, spec, page_number):
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    colors = {"background": "FFFFFF", "accent": "C8102E", "text": "232F3D", "muted": "526479", "stripe": "FAF1F3"}
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = rgb(colors["background"])
    logo = Path(__file__).resolve().parent / "pm-report" / "logo-unicom-digital.png"
    picture = slide.shapes.add_picture(str(logo), Inches(10.13), Inches(0.46), width=Inches(2.65))
    picture.name = "template.unicomDigitalLogo"
    add_rect(slide, "template.headerRule", 0.55, 1.05, 12.23, 0.025, colors["accent"])
    add_text(slide, "slot.footer.pageNumber", 11.9, 7.1, 0.8, 0.2, page_number, 9, colors["muted"], False, PP_ALIGN.RIGHT)
    kind = spec["type"]
    if kind == "cover":
        add_text(slide, "slot.title", 0.8, 2.4, 11.7, 1.1, spec["title"], 30, colors["text"], True)
        add_text(slide, "slot.subtitle", 0.85, 3.8, 11.5, 0.8, spec.get("subtitle", ""), 18, colors["muted"])
        return
    add_text(slide, "slot.title", 0.55, 0.35, 9.35, 0.6, spec.get("title") or ("目录" if kind == "agenda" else "后续工作"), 23, colors["text"], True)
    if kind == "table":
        columns = spec["columns"]
        rows = spec["rows"]
        table_height = min(5.1, 0.5 + len(rows) * 1.0)
        shape = slide.shapes.add_table(len(rows) + 1, len(columns), Inches(0.65), Inches(1.4), Inches(12.03), Inches(table_height))
        shape.table.rows[0].height = Inches(0.5)
        for table_row in list(shape.table.rows)[1:]:
            table_row.height = Inches((table_height - 0.5) / len(rows))
        shape.name = "slot.table"
        for row_index, values in enumerate([columns] + rows):
            for col_index, value in enumerate(values):
                cell = shape.table.cell(row_index, col_index)
                cell.text = value
                cell.fill.solid()
                cell.fill.fore_color.rgb = rgb(colors["accent"] if row_index == 0 else (colors["stripe"] if row_index % 2 else colors["background"]))
                cell.margin_top = Pt(2)
                cell.margin_bottom = Pt(2)
                cell.margin_left = Pt(7)
                cell.margin_right = Pt(7)
                for paragraph in cell.text_frame.paragraphs:
                    for run in paragraph.runs:
                        run.font.name = REPORT_FONT
                        run.font.size = Pt(10.5 if len(columns) >= 4 and len(rows) >= 5 else (12 if len(columns) >= 4 else 15))
                        run.font.bold = row_index == 0
                        run.font.color.rgb = rgb(colors["background"] if row_index == 0 else colors["text"])
        add_text(slide, "slot.note", 0.7, 1.5 + table_height, 11.8, 0.5, spec.get("note", ""), 11, colors["muted"])
    elif kind == "agenda":
        for index, item in enumerate(spec.get("items", [])):
            add_text(slide, f"slot.body.{index + 1}", 0.85, 1.5 + index * 0.57, 11.7, 0.45, f"{index + 1:02d}  {item}", 20, colors["text"])
    elif kind == "key-message":
        add_text(slide, "slot.body.1", 0.8, 1.5, 11.7, 1.75, spec.get("body", ""), 22, colors["text"])
        for index, item in enumerate(spec.get("bullets", [])):
            add_text(slide, f"slot.bullet.{index + 1}", 0.85, 3.5 + index * 0.95, 11.5, 0.85, "• " + item, 20, colors["text"])
    elif kind == "chart-with-insights":
        from pptx.chart.data import CategoryChartData
        from pptx.enum.chart import XL_CHART_TYPE
        data = CategoryChartData()
        data.categories = spec["chart"]["x"]
        for series in spec["chart"]["series"]:
            data.add_series(series["name"], series["values"])
        shape = slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.7), Inches(1.5), Inches(7.6), Inches(4.9), data)
        shape.name = "slot.chart.main"
        shape.chart.has_legend = len(spec["chart"]["series"]) > 1
        for index, series in enumerate(shape.chart.series):
            series.format.fill.solid()
            series.format.fill.fore_color.rgb = rgb(colors["accent"] if index == 0 else colors["muted"])
        for index, item in enumerate(spec.get("insights", [])):
            add_text(slide, f"slot.body.{index + 1}", 8.65, 1.8 + index * 1.4, 3.9, 1.2, item, 18, colors["text"])
    elif kind == "closing":
        add_text(slide, "slot.subtitle", 0.85, 1.6, 11.5, 1.0, spec.get("subtitle", ""), 22, colors["text"])
        for index, item in enumerate(spec.get("nextSteps", [])):
            add_text(slide, f"slot.body.{index + 1}", 0.85, 3.0 + index * 0.8, 11.5, 0.7, item, 20, colors["text"])
        add_text(slide, "slot.contact", 0.85, 6.5, 11.5, 0.3, spec.get("contact", ""), 12, colors["muted"])

def create_presentation(payload):
    deck = payload.get("deck")
    if not isinstance(deck, dict) or not isinstance(deck.get("slides"), list) or not deck["slides"]:
        raise ValueError("deck.slides required")
    slides = deck["slides"]
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    for index, slide_spec in enumerate(slides, start=1):
        add_report_slide(prs, slide_spec, index)
    save_presentation(prs, payload["outputPath"])
    return [
        f"pptx.createPresentation: generated {len(slides)} slide(s)",
        "pptx.createPresentation: theme " + deck["themeId"],
    ]

def fill_template_frame(frame, text):
    # Keep the layout's own paragraph alignment and run formatting.
    paragraph = frame.paragraphs[0]
    runs = paragraph.runs
    if len(frame.paragraphs) != 1 or len(runs) != 1:
        raise ValueError("a template field must use one paragraph and one styled run")
    first, *remaining = text.split("\n")
    run = runs[0]
    run.text = first
    for line in remaining:
        paragraph.add_line_break()
        following = paragraph.add_run()
        if run._r.rPr is not None:
            following._r.insert(0, copy(run._r.rPr))
        following.text = line


def create_template_presentation(payload):
    data = base64.b64decode(payload["templateBase64"], validate=True)
    if len(data) > payload["maxFileBytes"]:
        raise ValueError("template exceeds file size limit")
    presentation = Presentation(io.BytesIO(data))
    slot_pages = payload["slots"]
    if len(presentation.slides) != len(slot_pages):
        raise ValueError("template page count differs from catalog")
    for slide, slots in zip(presentation.slides, slot_pages):
        for shape in slide.shapes:
            if shape.name.startswith("slot:"):
                key = shape.name.removeprefix("slot:")
                fill_template_frame(shape.text_frame, slots.pop(key))
            if shape.has_table:
                for cell in shape.table.iter_cells():
                    marker = cell.text
                    if marker.startswith("{{") and marker.endswith("}}"):
                        key = marker[2:-2]
                        fill_template_frame(cell.text_frame, slots.pop(key))
        if slots:
            raise ValueError("template is missing declared fields")
    save_presentation(presentation, payload["outputPath"])
    return [f"已使用「{payload['templateName']}」模板，生成 {len(presentation.slides)} 页可编辑 PPT"]


def create_document(payload):
    try:
        from docx import Document
        from docx.oxml import OxmlElement
        from docx.oxml.ns import qn
        from docx.shared import Cm, Pt as WordPt
    except ImportError as exc:
        raise ValueError("python-docx is not available in the configured Office runtime") from exc
    spec = payload["document"]
    document = Document()
    section = document.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.top_margin = section.bottom_margin = Cm(2)
    section.left_margin = section.right_margin = Cm(2)
    for style_name in ["Normal", "Title", "Heading 1", "Heading 2", "Heading 3"]:
        style = document.styles[style_name]
        style.font.name = "Arial"
        style.element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:eastAsia"), "Microsoft YaHei")
    document.styles["Normal"].font.size = WordPt(11)
    document.styles["Normal"].paragraph_format.space_after = WordPt(8)
    document.styles["Normal"].paragraph_format.line_spacing = 1.2
    document.core_properties.title = spec["title"]
    document.add_heading(spec["title"], level=0)
    for block in spec["blocks"]:
        kind = block["type"]
        if kind == "paragraph":
            document.add_paragraph(block["text"])
        elif kind == "heading":
            document.add_heading(block["text"], level=block["level"])
        elif kind == "table":
            table = document.add_table(rows=1, cols=len(block["columns"]))
            table.style = "Table Grid"
            repeat_header = OxmlElement("w:tblHeader")
            table.rows[0]._tr.get_or_add_trPr().append(repeat_header)
            for cell, value in zip(table.rows[0].cells, block["columns"]):
                cell.text = value
                for run in cell.paragraphs[0].runs:
                    run.bold = True
            for values in block["rows"]:
                for cell, value in zip(table.add_row().cells, values):
                    cell.text = value
        else:
            raise ValueError("unsupported document block: " + str(kind))
    output = io.BytesIO()
    document.save(output)
    write_atomic(output.getvalue(), payload["outputPath"])
    return [f"docx.createDocument: generated {len(spec['blocks'])} native content block(s)"]


class DocxEditError(ValueError):
    """A fixed code safe to return without source text or parser details."""


WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"


def docx_paragraphs(container):
    for child in container:
        if child.tag == WORD + "p":
            yield child
        elif child.tag in (WORD + "tbl", WORD + "tr", WORD + "tc"):
            yield from docx_paragraphs(child)


def docx_text_groups(body):
    """Group plain inline text without crossing fields, hyperlinks or breaks."""
    field_depth = 0
    for paragraph in docx_paragraphs(body):
        in_field = field_depth > 0
        fields = list(paragraph.iter(WORD + "fldChar"))
        for field in fields:
            kind = field.get(WORD + "fldCharType")
            if kind == "begin":
                field_depth += 1
            elif kind == "end":
                field_depth = max(0, field_depth - 1)
        if in_field or fields or next(paragraph.iter(WORD + "fldSimple", WORD + "instrText"), None) is not None:
            continue
        group = []
        for run in paragraph:
            if run.tag == WORD + "pPr":
                continue
            if run.tag != WORD + "r":
                if group:
                    yield group
                    group = []
                continue
            for child in run:
                if child.tag == WORD + "rPr":
                    continue
                if child.tag == WORD + "t":
                    if child.text:
                        group.append(child)
                elif group:
                    yield group
                    group = []
        if group:
            yield group


def docx_find(body, find, occurrence):
    if not find:
        raise DocxEditError("DOCX_EDIT_NOT_FOUND")
    match = None
    found = 0
    for group in docx_text_groups(body):
        combined = "".join(node.text for node in group)
        offset = 0
        while (start := combined.find(find, offset)) != -1:
            offset = start + len(find)
            found += 1
            if occurrence is not None:
                if found == occurrence:
                    return group, start, offset
            elif match is not None:
                raise DocxEditError("DOCX_EDIT_AMBIGUOUS")
            else:
                match = group, start, offset
    if match is None:
        raise DocxEditError("DOCX_EDIT_NOT_FOUND")
    return match


def docx_replace(body, operation):
    group, start, end = docx_find(body, operation["find"], operation.get("occurrence"))
    offset = 0
    for node in group:
        original = node.text
        limit = offset + len(original)
        if offset < end and start < limit:
            before = original[:max(0, start - offset)]
            after = original[max(0, end - offset):]
            inserted = operation["replace"] if offset <= start else ""
            node.text = before + inserted + after
            if node.text and (node.text[0].isspace() or node.text[-1].isspace()):
                node.set(XML_SPACE, "preserve")
        offset = limit
        if offset >= end:
            break


def edit_document(payload):
    from lxml import etree

    document_path = "word/document.xml"
    content_types_path = "[Content_Types].xml"
    limit = min(120_000_000, payload["maxFileBytes"] * 6)
    xml_limit = min(4_000_000, payload["maxFileBytes"])

    def read_xml(archive, path):
        if archive.getinfo(path).file_size > xml_limit:
            raise DocxEditError("DOCX_EDIT_FORMAT")
        parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)
        root = etree.fromstring(archive.read(path), parser)
        if root.getroottree().docinfo.doctype:
            raise DocxEditError("DOCX_EDIT_FORMAT")
        return root

    try:
        data = base64.b64decode(payload["inputBase64"], validate=True)
        with zipfile.ZipFile(io.BytesIO(data)) as source:
            entries = source.infolist()
            names = {entry.filename for entry in entries}
            if (len(entries) > 4096 or len(names) != len(entries)
                    or sum(entry.file_size for entry in entries) > limit
                    or any(entry.flag_bits & 1 or entry.filename.lower().startswith("_xmlsignatures/")
                           or entry.filename.lower().endswith("/vbaproject.bin")
                           for entry in entries)):
                raise DocxEditError("DOCX_EDIT_FORMAT")
            types = read_xml(source, content_types_path)
            mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
            if not any(node.get("PartName") == "/" + document_path and node.get("ContentType") == mime for node in types):
                raise DocxEditError("DOCX_EDIT_FORMAT")
            root = read_xml(source, document_path)
            body = root.find(WORD + "body")
            if root.tag != WORD + "document" or body is None:
                raise DocxEditError("DOCX_EDIT_FORMAT")
            for operation in payload["operations"]:
                docx_replace(body, operation)
            document_xml = etree.tostring(root, encoding="UTF-8", xml_declaration=True)
            if len(document_xml) > xml_limit:
                raise DocxEditError("DOCX_EDIT_FORMAT")
            edited = io.BytesIO()
            with zipfile.ZipFile(edited, "w") as output:
                output.comment = source.comment
                for entry in entries:
                    content = document_xml if entry.filename == document_path else source.read(entry)
                    output.writestr(copy(entry), content)
    except (KeyError, zipfile.BadZipFile, etree.XMLSyntaxError, RuntimeError) as error:
        raise DocxEditError("DOCX_EDIT_FORMAT") from error
    write_atomic(edited.getvalue(), payload["outputPath"])
    return [f"docx.replaceText: replaced {len(payload['operations'])} selected occurrence(s)"]


def apply_operations(payload):
    prs = Presentation(io.BytesIO(base64.b64decode(payload["inputBase64"], validate=True)))
    summary = []
    for op in payload["operations"]:
        op_type = op.get("type")
        if op_type == "pptx.replaceText":
            find = read_text(op.get("find"), "find")
            replace = read_text(op.get("replace"), "replace", required=False) or ""
            count = 0
            for slide in target_slides(prs, op):
                for shape in slide.shapes:
                    count += replace_shape_text(shape, find, replace)
            summary.append(f"pptx.replaceText: replaced {count} occurrence(s)")
        elif op_type == "pptx.fillShapes":
            shapes = op.get("shapes")
            if not isinstance(shapes, list) or not shapes:
                raise ValueError("shapes must be a non-empty array")
            slides = target_slides(prs, op)
            count = 0
            for entry in shapes:
                if not isinstance(entry, dict):
                    raise ValueError("shape entry must be an object")
                name = read_text(entry.get("name"), "shape.name")
                text = read_text(entry.get("text"), "shape.text", required=False) or ""
                shape = find_shape_by_name(slides, name)
                if shape is None:
                    raise ValueError("shape not found: " + name)
                set_shape_text(shape, text)
                count += 1
            summary.append(f"pptx.fillShapes: filled {count} shape(s)")
        elif op_type == "pptx.addSlideFromLayout":
            slide = prs.slides.add_slide(resolve_layout(prs, op.get("layout")))
            title = read_text(op.get("title"), "title", required=False)
            body = read_text(op.get("body"), "body", required=False)
            if title is not None and slide.shapes.title is not None:
                slide.shapes.title.text = title
            if body is not None and not set_first_body_placeholder(slide, body):
                raise ValueError("body placeholder not found on new slide")
            shapes = op.get("shapes")
            if shapes is not None:
                if not isinstance(shapes, list):
                    raise ValueError("shapes must be an array")
                for entry in shapes:
                    name = read_text(entry.get("name"), "shape.name")
                    text = read_text(entry.get("text"), "shape.text", required=False) or ""
                    shape = find_shape_by_name([slide], name)
                    if shape is None:
                        raise ValueError("shape not found: " + name)
                    set_shape_text(shape, text)
            summary.append("pptx.addSlideFromLayout: added 1 slide")
        else:
            raise ValueError("unsupported pptx operation: " + str(op_type))
    save_presentation(prs, payload["outputPath"])
    return summary

try:
    payload = json.load(sys.stdin)
    if payload.get("mode") in ("writeWorkbook", "writePdf"):
        data = base64.b64decode(payload["bufferBase64"], validate=True)
        if payload["mode"] == "writePdf" and not data.startswith(b"%PDF-"):
            raise ValueError("invalid PDF bytes")
        if payload["mode"] == "writeWorkbook" and payload.get("templatePrintLayout") is True:
            data = layout_template_workbook(data)
        write_atomic(data, payload["outputPath"])
        summary = payload.get("summary", [])
    elif payload.get("mode") == "createPresentation":
        summary = create_presentation(payload)
    elif payload.get("mode") == "createTemplatePresentation":
        summary = create_template_presentation(payload)
    elif payload.get("mode") == "createDocument":
        summary = create_document(payload)
    elif payload.get("mode") == "editDocument":
        summary = edit_document(payload)
    else:
        summary = apply_operations(payload)
    print(json.dumps({"ok": True, "summary": summary}, ensure_ascii=False))
except DocxEditError as exc:
    print(json.dumps({"ok": False, "code": str(exc)}, ensure_ascii=False))
except Exception as exc:
    print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
    sys.exit(2)
