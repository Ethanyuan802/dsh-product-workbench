
import base64
import io
import json
import errno
import math
import unicodedata
import hashlib
import re
import sys
import os
import tempfile
import zipfile
from copy import copy
from pathlib import Path
from xml.dom import minidom

# The managed parent sends and receives UTF-8 on every platform.
for stream in (sys.stdin, sys.stdout):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8", errors="strict")


class EngineError(ValueError):
    def __init__(self, code, operation=None):
        super().__init__(code)
        self.code, self.operation = code, operation


try:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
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
        existing = document.getElementsByTagNameNS(namespace, "pageSetup")
        if existing and existing[0].getAttribute("fitToWidth") == "1" and existing[0].hasAttribute("fitToHeight"):
            return data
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


def validate_bytes(data, output):
    from lxml import etree
    suffix = Path(output).suffix.lower()
    if suffix == ".pdf":
        if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-1024:]:
            raise EngineError("INVALID_FILE")
        return
    main = {".docx": "word/document.xml", ".pptx": "ppt/presentation.xml", ".xlsx": "xl/workbook.xml"}.get(suffix)
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            items = archive.infolist()
            if (not main or main not in archive.namelist() or len(items)>12000 or
                    sum(i.file_size for i in items)>160_000_000 or archive.testzip()):
                raise EngineError("INVALID_FILE")
            parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)
            for item in items:
                if item.filename.endswith((".xml", ".rels")):
                    tree = etree.fromstring(archive.read(item), parser)
                    if tree.getroottree().docinfo.doctype: raise EngineError("INVALID_FILE")
            if suffix == ".xlsx":
                from posixpath import normpath
                manifest = etree.fromstring(archive.read(main), parser)
                rels = {r.get("Id"):r.get("Target") for r in etree.fromstring(archive.read("xl/_rels/workbook.xml.rels"), parser)}
                parts = {entry.get("PartName"): entry.get("ContentType","") for entry in etree.fromstring(archive.read("[Content_Types].xml"),parser)}
                sheets = manifest.findall("{*}sheets/{*}sheet")
                if not sheets: raise EngineError("INVALID_FILE")
                for sheet in sheets:
                    target = rels[sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")]
                    name = normpath("xl/"+target) if not target.startswith("/") else target[1:]
                    if name not in archive.namelist(): raise EngineError("INVALID_FILE")
                    if not parts.get("/"+name,"").endswith((".worksheet+xml",".chartsheet+xml",".dialogsheet+xml")):
                        raise EngineError("INVALID_FILE")
            elif suffix == ".pptx":
                if not len(Presentation(io.BytesIO(data)).slides): raise EngineError("INVALID_FILE")
            else:
                from docx import Document
                Document(io.BytesIO(data))
    except Exception as exc:
        raise EngineError("INVALID_FILE") from exc


def publish_new(temporary, output):
    # All publication paths must be exclusive. Never emulate with exists + replace.
    try:
        os.link(temporary, output)
    except FileExistsError:
        raise
    except OSError as exc:
        if exc.errno not in (errno.ENOTSUP, errno.EPERM, errno.EACCES, errno.EXDEV, errno.ENOSYS, errno.EINVAL):
            raise
        if sys.platform == "win32":
            os.rename(temporary, output)  # Windows rename fails if destination exists.
        elif sys.platform == "darwin":
            import ctypes
            libc = ctypes.CDLL(None, use_errno=True)
            if libc.renamex_np(os.fsencode(temporary), os.fsencode(output), 4) != 0:  # RENAME_EXCL
                if ctypes.get_errno() == errno.EEXIST: raise FileExistsError(output)
                raise EngineError("PUBLISH_UNSUPPORTED") from exc
        else:
            raise EngineError("PUBLISH_UNSUPPORTED") from exc


def write_atomic(data, output):
    if len(data) > payload["maxFileBytes"]:
        raise EngineError("OUTPUT_LIMIT")
    validate_bytes(data, output)
    parent = os.path.dirname(os.path.abspath(output))
    fd, temporary = tempfile.mkstemp(prefix=".workbench-office-", suffix=".tmp", dir=parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        payload["_digest"] = hashlib.sha256(data).hexdigest()
        # The parent can still verify an interrupted receipt by its pre-publication hash.
        if payload.get("receiptVersion") == 2:
            print(json.dumps({"prepared":payload["_digest"], "bytes": len(data)}), flush=True)
        publish_new(temporary, output)
    finally:
        Path(temporary).unlink(missing_ok=True)


def initialize_properties(file, title):
    """Only for newly authored files. Edits retain original provenance."""
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
    props = file.core_properties
    props.title = str(title or "")[:255]
    props.author = props.last_modified_by = props.comments = ""
    props.subject = props.keywords = props.category = ""
    props.created = props.modified = now
    props.revision = 1
    # Template previews and stored page/word counts do not describe the new file.
    package = file.part.package
    rels = package.rels if hasattr(package, "rels") else package._rels
    for rel in list(rels.values()):
        if rel.reltype.endswith(("/thumbnail", "/extended-properties")):
            rels.pop(rel.rId)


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
        raise EngineError("TEXT_REQUIRED")
    return value

def read_slide(prs, value):
    if value is None:
        return None
    if type(value) is not int or value < 1 or value > len(prs.slides):
        raise ValueError("slide must be a 1-based slide number")
    return prs.slides[value - 1]

def target_slides(prs, op):
    slide = read_slide(prs, op.get("slide"))
    return list(prs.slides) if slide is None else [slide]

def all_shapes(shapes):
    for shape in shapes:
        yield shape
        if hasattr(shape, "shapes"):
            yield from all_shapes(shape.shapes)


def matching_runs(paragraph):
    # Preserve hard breaks, fields, links and the untouched runs' styles.
    by_element = {run._r:run for run in paragraph.runs}
    group = []
    for node in paragraph._p:
        if node in by_element:
            group.append(by_element[node])
        elif group:
            yield group
            group = []
    if group: yield group


def replace_shape_text(shape, find, replace):
    frames = []
    if shape.has_text_frame:
        frames.append(shape.text_frame)
    if shape.has_table:
        frames.extend(c.text_frame for c in shape.table.iter_cells() if not c.is_spanned)
    count = 0
    for frame in frames:
        for para in frame.paragraphs:
            for runs in matching_runs(para):
                combined = "".join(r.text for r in runs)
                matches = list(re.finditer(re.escape(find), combined))
                for match in reversed(matches):
                    replace_span(runs, match.start(), match.end(), replace)
                count += len(matches)
    return count


def find_shape_by_name(slides, name):
    found = [s for slide in slides for s in all_shapes(slide.shapes) if s.name == name]
    if len(found) > 1: raise EngineError("SHAPE_AMBIGUOUS")
    if not found: raise EngineError("SHAPE_NOT_FOUND")
    return found[0]


def replacement(entry, key):
    value = entry.get(key)
    if not isinstance(value, str) or (value and not value.strip()):
        raise EngineError("TEXT_REQUIRED")
    return value


def set_shape_text(shape, text):
    if not getattr(shape, "has_text_frame", False):
        raise ValueError("shape has no text frame: " + getattr(shape, "name", "unknown"))
    para = shape.text_frame.paragraphs[0]
    if len(shape.text_frame.paragraphs) == 1 and para.runs and "\n" not in text:
        para.runs[0].text = text
        for r in para.runs[1:]: r.text = ""
    else:
        shape.text = text

def resolve_layout(prs, raw):
    if raw is None:
        return prs.slide_layouts[1 if len(prs.slide_layouts) > 1 else 0]
    if type(raw) is int:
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

def fill_named_shapes(slides, entries, occupied):
    """Resolve each target once. Never overwrite another field in the same operation."""
    if not isinstance(entries, list):
        raise EngineError("SHAPES_REQUIRED")
    for entry in entries:
        if not isinstance(entry, dict):
            raise EngineError("SHAPES_REQUIRED")
        name = read_text(entry.get("name"), "shape.name")
        text = replacement(entry, "text")
        shape = find_shape_by_name(slides, name)
        if shape._element in occupied:
            raise EngineError("SHAPE_CONFLICT")
        occupied.add(shape._element)
        set_shape_text(shape, text)


def add_populated_slide(prs, op):
    slide = prs.slides.add_slide(resolve_layout(prs, op.get("layout")))
    occupied = set()
    title = read_text(op.get("title"), "title", required=False)
    body = read_text(op.get("body"), "body", required=False)
    if title is not None:
        heading = slide.shapes.title
        if heading is None:
            raise EngineError("TITLE_MISSING")
        heading.text = title
        occupied.add(heading._element)
    if body is not None:
        target = next((shape for shape in slide.placeholders
                       if shape != slide.shapes.title and shape.has_text_frame), None)
        if target is None:
            raise EngineError("BODY_MISSING")
        target.text = body
        occupied.add(target._element)
    if op.get("shapes") is not None:
        fill_named_shapes([slide], op["shapes"], occupied)
    if not any(shape.has_text_frame and shape.text.strip() for shape in all_shapes(slide.shapes)
               if shape._element in occupied):
        raise EngineError("EMPTY_SLIDE")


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
    frame.margin_left=frame.margin_right=Pt(2)
    frame.margin_top=frame.margin_bottom=Pt(1)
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

def units(value):
    return sum(1 if unicodedata.east_asian_width(c) in "WFA" else 0.56 for c in str(value))

def column_shares(columns,rows):
    # A short identifier must not use as much space as a long acceptance criterion.
    sizes=[max(4,units(name),max((units(row[i]) for row in rows),default=0)**0.85) for i,name in enumerate(columns)]
    floor=min(.12,.64/len(columns))
    return [floor+(1-len(columns)*floor)*width/sum(sizes) for width in sizes]

def _balance_table_widths(shares, lengths, size):
    """Redistribute spare points in PPT only. Never add a line to a donor cell."""
    count = len(shares)
    if count < 2 or count > 12 or len(lengths) > 80:
        return shares
    total = 866.0
    widths = [w * total for w in shares]
    min_width = min(.12, .64 / count) * total
    by_col = list(zip(*lengths))
    # 7 pt per side, plus 5 pt reserve for rounding and mixed-script metrics.
    def capacity(pt):
        return max(1, int((pt - 19 + 1e-6) / size))
    def stats(i, pt):
        cap = capacity(pt)
        lines = tuple(max(1, math.ceil(n / cap)) for n in by_col[i])
        # Check the next capacity too if the renderer may fit one extra glyph.
        roomy = max(cap, int((pt - 14) / size))
        short = sum(any(n > c and 0 < n % c <= 4 for c in (cap, roomy))
                    for n in by_col[i])
        return lines, short
    for _ in range(count * 2):
        current = [stats(i, w) for i, w in enumerate(widths)]
        if not any(s for _, s in current):
            break
        best = None
        for i, (lines, short) in enumerate(current):
            if not short:
                continue
            for extra in range(1, 5):
                delta = 19 + (capacity(widths[i]) + extra) * size - widths[i]
                new_lines, new_short = stats(i, widths[i] + delta)
                if (new_short, sum(new_lines)) >= (short, sum(lines)):
                    continue
                for j, (donor_lines, donor_short) in enumerate(current):
                    if j == i or widths[j] - delta < min_width:
                        continue
                    after, after_short = stats(j, widths[j] - delta)
                    if after != donor_lines or after_short > donor_short:
                        continue
                    # Prefer unused space in short columns to narrowing long text.
                    spare = widths[j] - (19 + min(capacity(widths[j]), math.ceil(max(by_col[j]))) * size)
                    rank = (new_short - short, sum(new_lines) - sum(lines),
                            donor_short, -round(spare,3), delta, i, j)
                    if best is None or rank < best:
                        best = rank
        if best is None and 3 <= count <= 5:
            # Long mixed-script phrases sometimes need the spare width of
            # two columns. Keep donor line counts and short tails unchanged.
            pair = None
            for i, (lines, short) in enumerate(current):
                if not short:
                    continue
                for extra in range(1, 6):
                    delta = 19 + (capacity(widths[i]) + extra) * size - widths[i]
                    after, tails = stats(i, widths[i] + delta)
                    if tails >= short:
                        continue
                    for j in range(count):
                        if j == i:
                            continue
                        for k in range(j + 1, count):
                            if i == k:
                                continue
                            for split in range(1, 9):
                                first = delta * split / 9
                                second = delta - first
                                if min(widths[j]-first, widths[k]-second) < min_width:
                                    continue
                                left, lt = stats(j, widths[j]-first)
                                if left != current[j][0] or lt > current[j][1]:
                                    continue
                                right, rt = stats(k, widths[k]-second)
                                if right != current[k][0] or rt > current[k][1]:
                                    continue
                                score = (tails-short, sum(after)-sum(lines), delta,
                                         abs(first-second), i, j, k, first, second)
                                if pair is None or score < pair:
                                    pair = score
            if pair is not None:
                _, _, delta, _, i, j, k, first, second = pair
                widths[i] += delta
                widths[j] -= first
                widths[k] -= second
                continue
        if best is None:
            break
        _, _, _, _, delta, i, j = best
        widths[i] += delta
        widths[j] -= delta
    return [w / total for w in widths]

def table_layout(columns, rows):
    shares = column_shares(columns, rows)
    data = [columns] + rows
    lengths = [[units(v) for v in row] for row in data]
    def height(widths, size, values):
        caps = [max(1, int((w * 866 - 19 + 1e-6) / size)) for w in widths]
        return [max(.5, max(math.ceil(n / cap) for n, cap in zip(row, caps))
                    * size * 1.32 / 72 + .14) for row in values]
    # Freeze original font and pagination choice before redistributing space.
    for size in (16, 15, 14, 13, 12):
        heights = height(shares, size, lengths)
        if sum(heights) <= 4.95:
            break
    # Mixed scripts may introduce extra spacing around Latin runs in Office.
    padded = [[n + (.8 if re.search(r"[A-Za-z0-9]", str(v)) and
                     re.search(r"[\u3400-\u9fff]", str(v)) else 0)
               for n, v in zip(ns, row)] for ns, row in zip(lengths, data)]
    adjusted = _balance_table_widths(shares, padded, size)
    proposed = height(adjusted, size, padded)
    if sum(proposed) > sum(heights) + 1e-6 and sum(proposed) <= 4.95:
        # The original estimate omits mixed-script spacing. A correction that
        # fits one page must not be discarded solely for that missing reserve.
        baseline=height(shares, size, padded)
        if all(new<=old+1e-6 for new,old in zip(proposed,baseline)):
            return adjusted,size,proposed
    if sum(proposed) > sum(heights) + 1e-6:
        return shares, size, heights
    return adjusted, size, proposed


def paragraph_width(text, points):
    # Rebalance hanging tails through native line wrapping, never split runs.
    normal=11.85
    if "\n" in text or "\r" in text:
        return normal
    n=units(text)
    cap=math.floor((normal*72-6)/points)
    lines=math.ceil(n/cap)
    if not (2<=lines<=4 and n-(lines-1)*cap<=6):
        return normal
    needed=math.ceil(n/(lines-1))
    if (needed*points+7)/72<=12.04:
        return (needed*points+7)/72
    return max(10.15,min(normal,(math.ceil(n/lines)*points+7)/72))

def insight_width(text, points):
    # Borrow at most a few points from the outer gutter. A short tail otherwise
    # gets a narrower text box, balancing its lines without shrinking the font.
    n = units(text)
    normal = 3.74
    cap = int((normal*72-4)/points)
    if n<=cap or n%cap>3 or n%cap==0:
        return normal
    lines=math.ceil(n/cap)
    fit=math.ceil(n/(lines-1))
    if (fit*points+6)/72<=3.92:
        return (fit*points+6)/72
    return max(3.28,min(normal,(math.ceil(n/lines)*points+6)/72))

def _brief_grid(spec):
    """Budget for lead, evidence and takeaway together. Fall back to full width before splitting."""
    cols, rows = spec["columns"],spec["rows"]
    style = spec.get("layout") or ("timeline" if re.search(r"阶段|时间|时点|日期|节点",cols[0]) else "matrix")
    note = spec.get("note","")
    data=[cols]+rows
    for variant in dict.fromkeys([style,"matrix"]):
        grid=data
        if variant=="timeline" and 2<=len(rows)<=4 and len(cols)<=4:
            grid=[list(line) for line in zip(*data)]
        if variant=="evidence" and (not note or len(cols)>3):continue
        width=8.17 if variant=="evidence" else 12.21
        top=1.27+spec.get("_lead_height",.83) if spec.get("body") else 1.35
        if spec.get("_lead_heading"):
            top += .4
        end=6.88 if not note or variant=="evidence" else 6.01
        # Search widths in character increments, keeping numeric and short headings intact.
        measures=[[units(v)+(.55 if re.search('[a-zA-Z0-9]',v) else 0) for v in row] for row in grid]
        mx=[max(v) for v in zip(*measures)]
        for font in (17,16,15,14):
            total=width*72
            base=[max(57,min(10,m[0]+.35)*font+15) for m in zip(*measures)]
            if sum(base)>total:continue
            weights=[v**.73 for v in mx]
            widths=[b+(total-sum(base))*w/sum(weights) for b,w in zip(base,weights)]
            def score(ws):
                capacities=[max(1,int((w-15)/font)) for w in ws]
                counts=[[math.ceil(v/k) for v,k in zip(row,capacities)] for row in measures]
                heights=[max(.49,max(line)*font*1.34/72+.115) for line in counts]
                awkward=sum(v>k and 0<v%k<2.2 for row in measures for v,k in zip(row,capacities))
                return (round(sum(heights),3),sum(map(sum,counts))+awkward*2+sum(line[0]-1 for line in counts)*2),heights
            grade,hs=score(widths)
            for _ in range(8):
                choice=None
                for a,w in enumerate(widths):
                    for b in range(len(widths)):
                        if a==b:continue
                        for dx in (font,2*font,3*font):
                            if w-dx<base[a]:continue
                            ws=widths.copy()
                            ws[a]-=dx
                            ws[b]+=dx
                            rank,alt=score(ws)
                            if rank<grade:
                                choice=(ws,alt)
                                grade=rank
                if not choice:break
                widths,hs=choice
            if sum(hs)<=end-top:
                bonus=(end-top-sum(hs))/(len(hs)-1)
                return variant,grid,top,width,font,widths,[hs[0]]+[h+bonus for h in hs[1:]]
    return None


def _brief_table(slide,spec,plan,palette=None):
    style,grid,top,width,pts,widths,heights=plan
    red,navy,slate="BE1230","192E45","39566F"
    if spec.get("body"):
        if spec.get("_lead_heading"):
            add_text(slide,"field.0.label",.55,1.18,12.2,.39,spec["_lead_heading"],17,"C7000B",True)
        lead=add_text(slide,"slot.body.1",.55,1.58 if spec.get("_lead_heading") else 1.18,
                      12.2,spec.get("_lead_height",.83),spec["body"],17,"222222" if palette else navy)
        lead.text_frame.vertical_anchor=MSO_ANCHOR.MIDDLE
    shape=slide.shapes.add_table(len(grid),len(grid[0]),Inches(.56),Inches(top),Inches(width),Inches(sum(heights)))
    shape.name="slot.table"
    table=shape.table
    table.first_row=True
    table.horz_banding=False
    for j,w in enumerate(widths):table.columns[j].width=Pt(w)
    for i,row in enumerate(grid):
        table.rows[i].height=Inches(heights[i])
        for j,txt in enumerate(row):
            cell=table.cell(i,j)
            cell.vertical_anchor=MSO_ANCHOR.MIDDLE
            cell.margin_top=cell.margin_bottom=Pt(1)
            cell.margin_left=cell.margin_right=Pt(6)
            cell.fill.solid()
            category=not j
            last=j==len(row)-1
            background=("EFF3F7" if i%2 else "F9FAFC")
            color=navy
            if not i:
                color="FFFFFF"
                background=red if style in ("matrix","evidence") or (style=="comparison" and last) or (style=="ledger" and category) else slate
            elif style=="comparison" and last:
                background="FCE9EB" if i%2 else "FFF5F5"
            elif category:
                background=("F8E9EB" if i%2 else "FCF2F3") if style in ("timeline","ledger") else ("E0E9F1" if i%2 else "EAF0F6")
                if style in ("timeline","ledger"):color="A50D28"
            if palette:
                background = palette[0] if not i else palette[1] if i%2 else "FFFFFF"
                color = "222222" if i else "FFFFFF"
            cell.fill.fore_color.rgb=rgb(background)
            cell.text=txt
            for p in cell.text_frame.paragraphs:
                p.space_before=p.space_after=Pt(0)
                p.line_spacing=1.06
                numeric=bool(re.fullmatch(r"[0-9.%+~<>—–至约万台元人年月日秒：/ ]+",txt))
                p.alignment=PP_ALIGN.CENTER if not i or numeric or (category and units(txt)<9) else PP_ALIGN.LEFT
                for run in p.runs:
                    run.font.name=REPORT_FONT
                    run.font.size=Pt(pts)
                    run.font.bold=not i or category or (style=="ledger" and numeric)
                    run.font.color.rgb=rgb(color)
    if spec.get("note"):
        text=spec['note']
        if style=="evidence":
            if not palette:add_rect(slide,"slot.note.rule",9.03,top,3.73,.038,red)
            note=add_text(slide,"slot.note",9.04,top+.24,3.69,sum(heights)-.36,text,18 if units(text)<=75 else 16,navy,True)
        else:
            if not palette:add_rect(slide,"slot.note.rule",.57,6.26,.045,.52,red)
            note=add_text(slide,"slot.note",.76,6.11,11.94,.82,text,16 if units(text)<=94 else 15,"9F112B",True)
        note.text_frame.vertical_anchor=MSO_ANCHOR.MIDDLE


def _brief_path(slide,spec):
    # Preserve a complete reading order. Each operation and handoff stays editable.
    steps=spec["steps"]
    count=len(steps)
    navy="223D55"
    lead=add_text(slide,"slot.body.1",.55,1.23,12.22,.96,spec["body"],17,navy)
    lead.text_frame.vertical_anchor=MSO_ANCHOR.MIDDLE
    stride=12.19/count
    for i,step in enumerate(steps):
        x=.56+i*stride
        key="step."+str(i+1)+"."
        title=slide.shapes.add_shape(MSO_SHAPE.CHEVRON, Inches(x), Inches(2.59), Inches(stride-.028), Inches(.71))
        title.name=key+"actor"
        title.line.fill.background()
        title.fill.solid()
        title.fill.fore_color.rgb=rgb("BF1532" if i==count-1 else ("25445E" if i%2==0 else "3C617C"))
        title.adjustments[0]=.20
        f=title.text_frame
        f.clear()
        f.margin_left=f.margin_right=Pt(1)
        f.vertical_anchor=MSO_ANCHOR.MIDDLE
        p=f.paragraphs[0]
        p.alignment=PP_ALIGN.CENTER
        run=p.add_run()
        run.text=step["actor"]
        run.font.name=REPORT_FONT
        run.font.size=Pt(16 if count==5 else 18)
        run.font.bold=True
        run.font.color.rgb=rgb("FFFFFF")
        size=16 if count>3 else 18
        if count>3 and i:add_rect(slide,key+"rule",x-.012,3.55,.011,1.94,"D2DDE6")
        box=add_text(slide,key+"action",x+.13,3.49,stride-.26,2.12,step["action"],size,navy)
        box.text_frame.paragraphs[0].line_spacing=1.15
    add_rect(slide,"flow.rule",.58,5.83,12.15,.015,"D9E1EA")
    end=add_text(slide,"flow.exception",.57,6.02,12.14,.93,spec["exception"],17,"A91733",True)
    end.text_frame.vertical_anchor=MSO_ANCHOR.MIDDLE


def paginate(slides):
    out=[]
    for spec in slides:
        if spec["type"]!="table":
            out.append(spec)
            continue
        rows=spec["rows"]
        if spec.get("layout") or spec.get("body"):
            if _brief_grid(spec):
                out.append(spec)
                continue
            if len(rows)==1:
                raise EngineError("LAYOUT_INVALID")
            cut=(len(rows)+1)//2
            pages=paginate([dict(spec,rows=rows[:cut]),dict(spec,rows=rows[cut:])])
            for i,current in enumerate(pages):
                if i:current["title"]=spec["title"]+"（续）"
            out.extend(pages)
            continue
        _,size,heights=table_layout(spec["columns"],rows)
        if (size>=14 and sum(heights)<=4.95) or len(rows)==1:
            out.append(spec)
        else:
            mid=(len(rows)+1)//2
            pages=paginate([dict(spec,rows=rows[:mid]),dict(spec,rows=rows[mid:])])
            for i,current in enumerate(pages):
                if i:current["title"]=spec["title"]+"（续）"
            out.extend(pages)
    return out

def _scenario_cover(deck, fields):
    """Keep the packaged master, cover and header. Discard unfilled sample slides."""
    header = tuple(deck.slides[1].shapes)[:4]
    sample = next(shape.table for slide in deck.slides for shape in slide.shapes if shape.has_table)
    palette = tuple(str(sample.cell(i, 0).fill.fore_color.rgb) for i in (0, 1))
    cover = deck.slides[0]
    for shape in list(cover.shapes):
        if not shape.has_text_frame:
            if shape.top < Inches(1):
                shape.name = "template.unicomDigitalLogo"
            continue
        if shape.name.startswith("slot:"):
            key = shape.name[5:]
            text = fields.get(key, "")
            if text:
                fill_template_frame(shape.text_frame, text)
                shape.name = "slot." + key
                # Keep long names within the original slot, including the narrower R&D cover.
                run = shape.text_frame.paragraphs[0].runs[0]
                size = run.font.size.pt
                while size > 12:
                    cols = max(1, int((shape.width.pt-4)/size))
                    lines = sum(max(1, math.ceil(units(line)/cols)) for line in text.split("\n"))
                    if lines * size * 1.48 <= shape.height.pt:
                        break
                    size -= 1
                for part in shape.text_frame.paragraphs[0].runs:
                    part.font.size = Pt(size)
                continue
        elif shape.text and "注意保密" not in shape.text and not any(
            suffix in fields["title"] and suffix in shape.text
            for suffix in ("实施方案", "发布方案", "进展与规划", "验收汇报")
        ):
            continue
        # Do not add confidentiality assertions or duplicate an authored report title.
        shape._element.getparent().remove(shape._element)
    ids = deck.slides._sldIdLst
    for item in list(ids)[1:]:
        deck.part.drop_rel(item.rId)
        ids.remove(item)
    deck._element.sldSz.set("type", "screen16x9")
    return header, palette


def _scenario_header(slide, header, title, page_number):
    from copy import deepcopy
    logo, heading, rule, number = header
    picture = slide.shapes.add_picture(io.BytesIO(logo.image.blob), logo.left, logo.top, logo.width, logo.height)
    picture.name = "template.unicomDigitalLogo"
    for source, name, text in ((heading, "slot.title", title), (rule, "template.headerRule", None),
                               (number, "slot.footer.pageNumber", f"{page_number:02d}")):
        slide.shapes._spTree.insert_element_before(deepcopy(source._element), "p:extLst")
        shape = slide.shapes[-1]
        shape.name = name
        if text is not None:
            fill_template_frame(shape.text_frame, text)
        if source is heading:
            run = shape.text_frame.paragraphs[0].runs[0]
            run.font.size = Pt(min(run.font.size.pt, int((shape.width.pt-8)/max(1,units(text)))))


def add_report_slide(prs, spec, page_number, scenario=None):
    slide = prs.slides.add_slide(prs.slide_layouts[6 if len(prs.slide_layouts)>6 else 0])
    colors = {"background": "FFFFFF", "accent": "C8102E", "text": "232F3D", "muted": "526479", "stripe": "FAF1F3"}
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = rgb(colors["background"])
    kind = spec["type"]
    if scenario:
        header, palette = scenario
        _scenario_header(slide, header, spec["title"], page_number)
        colors.update(accent=palette[0], stripe=palette[1], text="222222", muted="666666")
    else:
        logo = Path(__file__).resolve().parent / "pm-report" / "logo-unicom-digital.png"
        picture = slide.shapes.add_picture(str(logo), Inches(10.13), Inches(0.46), width=Inches(2.65))
        picture.name = "template.unicomDigitalLogo"
        add_rect(slide, "template.headerRule", 0.55, 1.05, 12.23, 0.025, colors["accent"])
        add_text(slide, "slot.footer.pageNumber", 11.9, 7.1, 0.8, 0.2, page_number, 9, colors["muted"], False, PP_ALIGN.RIGHT)
        add_rect(slide,"template.topRule",0,0,40/3,.043,colors["accent"])
        add_rect(slide,"template.footerRule",.55,7.025,12.23,.009,"DDE4EB")
        if kind == "cover":
            add_text(slide, "slot.title", 0.56, 2.44, 12.15, 1.43, spec["title"], min(33,int(850/max(1,units(spec["title"])))), colors["text"], True)
            add_text(slide, "slot.subtitle", 0.58, 3.84, 12, 1.05, spec.get("subtitle", ""), 19, colors["muted"])
            return
        add_text(slide, "slot.title", 0.55, 0.37, 9.35, 0.6, spec.get("title") or ("目录" if kind == "agenda" else "后续工作"), min(23, int(650/max(1,units(spec.get("title",""))))), colors["text"], True)
    if kind=="table" and (spec.get("layout") or spec.get("body")):
        _brief_table(slide,spec,_brief_grid(spec),palette if scenario else None)
        return
    if kind=="flow" and spec.get("body"):
        _brief_path(slide,spec)
        return
    if kind=="illustration":
        from PIL import Image, ImageOps
        raw=io.BytesIO(base64.b64decode(spec["image"],validate=True))
        with Image.open(raw,formats=["PNG","JPEG"]) as im:
            if im.width*im.height>26000000:raise ValueError("image too large")
            result=ImageOps.exif_transpose(im).convert("RGB")
            result.thumbnail((2400,1800))
            img=io.BytesIO()
            result.save(img,"PNG")
            w,h=result.size
        scale=min(7.55/w,5.15/h)
        picture=slide.shapes.add_picture(img,Inches(.63+(7.55-w*scale)/2),Inches(1.42+(5.15-h*scale)/2),width=Inches(w*scale),height=Inches(h*scale))
        picture.name="source.illustration"
        pts=spec["points"]
        for i,value in enumerate(pts):
            y=1.48+5.34/len(pts)*i
            if not scenario:add_rect(slide,f"caption.{i}.rule",8.53,y,4.07,.022,"C8102E" if i==0 else "D6DFE9")
            add_text(slide,f"caption.{i}.text",8.53,y+.16,4.10,5.34/len(pts)-.19,value,15 if units(value)>44 else 17,"192C43",i==0)
        return
    if kind == "flow":
        count = len(spec["steps"])
        width = (12.0 - 0.32 * (count - 1))/count
        for i, step in enumerate(spec["steps"]):
            x = 0.66 + i*(width+0.32)
            key = f"step.{i+1}."
            add_rect(slide,key+"panel",x,1.85,width,3.7,"F1F4F8")
            add_text(slide,key+"ordinal",x+0.05,2.02,width-0.1,0.56,f"{i+1:02d}",21,colors["accent"],True,PP_ALIGN.CENTER)
            add_text(slide,key+"actor",x+0.05,2.74,width-0.1,0.65,step["actor"],16,colors["text"],True,PP_ALIGN.CENTER)
            add_text(slide,key+"action",x+0.08,3.6,width-0.16,1.68,step["action"],16,colors["text"],False,PP_ALIGN.CENTER)
            if i<count-1:
                arrow=slide.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW,Inches(x+width+0.03),Inches(3.5),Inches(0.26),Inches(0.22))
                arrow.fill.solid()
                arrow.fill.fore_color.rgb=rgb(colors["muted"])
                arrow.line.fill.background()
                arrow.name=key+"arrow"
        add_text(slide,"flow.exception",0.62,6.0,12.1,0.89,spec["exception"],17,colors["accent"],True)
    elif kind == "alternatives":
        add_text(slide,"options.rule",0.65,1.43,12.0,0.55,"以下两种方式任选其一，结果不相加",20,colors["accent"],True,PP_ALIGN.CENTER)
        for i,item in enumerate(spec["options"]):
            x=0.7+i*6.46
            key=f"option.{i+1}."
            add_rect(slide,key+"panel",x,2.32,5.46,3.6,"F1F4F8")
            add_text(slide,key+"name",x+0.09,2.61,5.28,0.75,item["name"],19,colors["text"],True,PP_ALIGN.CENTER)
            add_text(slide,key+"formula",x+0.08,3.52,5.3,0.86,item["formula"],18,colors["text"],False,PP_ALIGN.CENTER)
            add_text(slide,key+"result",x+0.08,4.60,5.3,0.86,item["result"],27,colors["accent"],True,PP_ALIGN.CENTER)
        add_text(slide,"options.or",6.23,3.76,0.86,0.57,"或",21,colors["accent"],True,PP_ALIGN.CENTER)
        if spec.get("note"):
            add_text(slide,"options.note",0.67,6.2,12.0,0.69,spec["note"],16,colors["muted"])
    elif kind == "table":
        columns = spec["columns"]
        rows = spec["rows"]
        timeline=bool(re.search(r"日期|时间|时点|节点|阶段|里程碑",columns[0])) and len(rows)>=2 and all(re.search(r"年|月|季度|阶段|迄今|至今|^\d+[./-]\d+",r[0]) for r in rows)
        shares,point_size,heights=table_layout(columns,rows)
        table_height = max(sum(heights),min(4.96,0.58+len(rows)*1.22))
        shape = slide.shapes.add_table(len(rows) + 1, len(columns), Inches(0.65), Inches(1.4), Inches(12.03), Inches(table_height))
        for i,w in enumerate(shares):shape.table.columns[i].width=Inches(w*12.03)
        spare=(table_height-sum(heights))/len(rows)
        for i,h in enumerate(heights):shape.table.rows[i].height=Inches(h+(spare if i else 0))
        shape.name = "slot.table"
        for row_index, values in enumerate([columns] + rows):
            for col_index, value in enumerate(values):
                cell = shape.table.cell(row_index, col_index)
                cell.text = value
                cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                cell.fill.solid()
                cell.fill.fore_color.rgb = rgb(colors["accent"] if row_index == 0 else (colors["stripe"] if row_index % 2 else colors["background"]))
                if timeline and not scenario:
                    cell.fill.fore_color.rgb = rgb(("354A60" if col_index else colors["accent"]) if row_index==0 else ("FAEFF1" if col_index==0 else ("EFF3F8" if row_index%2 else "F8FAFC")))
                cell.margin_top = Pt(2)
                cell.margin_bottom = Pt(2)
                cell.margin_left = Pt(7)
                cell.margin_right = Pt(7)
                for paragraph in cell.text_frame.paragraphs:
                    for run in paragraph.runs:
                        run.font.name = REPORT_FONT
                        run.font.size = Pt(point_size)
                        run.font.bold = row_index == 0 or (timeline and col_index==0)
                        run.font.color.rgb = rgb(colors["background"] if row_index == 0 else (colors["accent"] if timeline and col_index==0 else colors["text"]))
        if spec.get("note"):
            # Reserve two lines for a 100-character note above the footer at 7.1".
            add_text(slide, "slot.note", 0.65, 1.5 + table_height, 12.03, 0.60, spec["note"], 14, colors["muted"])
    elif kind == "agenda":
        for index, item in enumerate(spec.get("items", [])):
            add_text(slide, f"slot.body.{index + 1}", 0.85, 1.5 + index * 0.57, 11.7, 0.45, f"{index + 1:02d}  {item}", 20, colors["text"])
    elif kind == "key-message":
        body=spec.get("body","")
        bullets=spec.get("bullets",[])
        if body:
            add_text(slide,"slot.body.1",0.72,1.45,paragraph_width(body,20 if bullets else 24),2.0 if bullets else 4.8,body,20 if bullets else 24,colors["text"],units(body)<=72)
        y=3.54 if body else 1.58
        pitch=min((6.9-y)/max(1,len(bullets)),1.7)
        for index,item in enumerate(bullets):
            at=y+pitch*index
            if not scenario:
                add_rect(slide,f"bullet.{index}.rule",.77,at+.102,.065,.256,colors["accent"])
            add_text(slide,f"slot.bullet.{index+1}",.72 if scenario else 1.04,at,11.57,pitch-.05,item,18 if body else 20,colors["text"])
    elif kind == "chart-with-insights":
        from pptx.chart.data import CategoryChartData
        from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION, XL_LABEL_POSITION
        series_list=spec["chart"]["series"]
        line=spec["chart"]["kind"]=="line"
        data = CategoryChartData()
        data.categories = spec["chart"]["x"]
        for series in series_list:
            data.add_series(series["name"], series["values"])
        dense=len(data.categories)*len(series_list)>12
        shape = slide.shapes.add_chart(XL_CHART_TYPE.LINE_MARKERS if line else XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.52), Inches(1.57), Inches(7.9), Inches(3.54 if dense else 4.98), data)
        shape.name = "slot.chart.main"
        chart=shape.chart
        if len(series_list)==1:
            # Some viewers infer a title from the only series, others do not.
            chart.has_legend=False
            chart.has_title=True
            title=chart.chart_title.text_frame
            title.text=series_list[0]["name"]
            title.paragraphs[0].font.size=Pt(15)
        else:
            chart.has_legend=True
            chart.legend.position=XL_LEGEND_POSITION.BOTTOM
            chart.legend.include_in_layout=False
            chart.legend.font.size=Pt(13)
        # Preserve room for long labels and for multi-series charts.
        short_axis=len(data.categories)<=6 and max(units(x) for x in spec["chart"]["x"])*len(data.categories)<=34
        chart.category_axis.tick_labels.font.size=Pt(14 if short_axis else (12 if len(data.categories)<=6 else 10))
        chart.value_axis.tick_labels.font.size=Pt(13 if not dense else 11)
        for index,series in enumerate(chart.series):
            ink=rgb([colors["accent"],"395E88","32877F"][index])
            series.format.fill.solid()
            series.format.fill.fore_color.rgb=ink
            if line:
                series.format.line.color.rgb=ink
                series.format.line.width=Pt(2.5)
        plot=chart.plots[0]
        count=len(data.categories)*len(series_list)
        if count<=12 and (not line or len(series_list)==1):
            plot.has_data_labels=True
            labels=plot.data_labels
            labels.font.size=Pt(15 if count<=6 and max(len(str(a)) for s in series_list for a in s["values"])<=7 else 12)
            labels.font.bold=True
            labels.position=XL_LABEL_POSITION.ABOVE if line else XL_LABEL_POSITION.OUTSIDE_END
        elif dense:
            # Editable endpoint table. Long series names wrap vertically in
            # the chart's built-in data table on some Office renderers.
            x=spec["chart"]["x"]
            table=slide.shapes.add_table(len(series_list)+1,3,Inches(.64),Inches(5.21),Inches(7.64),Inches(1.4))
            table.name="slot.chart.endpoints"
            for j,w in enumerate([3.84,1.90,1.90]):table.table.columns[j].width=Inches(w)
            pairs=[["首末值对照",x[0],x[-1]]]+[[r["name"],str(r["values"][0]),str(r["values"][-1])] for r in series_list]
            for i,row in enumerate(pairs):
                for j,value in enumerate(row):
                    cell=table.table.cell(i,j)
                    cell.text=value
                    cell.margin_top=cell.margin_bottom=Pt(1)
                    cell.margin_left=cell.margin_right=Pt(4)
                    cell.fill.solid()
                    cell.fill.fore_color.rgb=rgb("EBF0F6" if not i else "FAFBFC")
                    for para in cell.text_frame.paragraphs:
                        para.alignment=PP_ALIGN.RIGHT if j else PP_ALIGN.LEFT
                        for run in para.runs:
                            run.font.name=REPORT_FONT
                            run.font.size=Pt(min(13,max(9,int((126 if j else 248)/max(1,units(value))))))
                            run.font.bold=not i or j==2
                            run.font.color.rgb=rgb(colors["text"] if not i or j else [colors["accent"],"395E88","32877F"][i-1])
        add_rect(slide,"insights.rule",8.63,1.51,.012,4.98,"DAE1E9")
        if spec.get("body"):
            add_text(slide,"slot.chart.context",.60,6.60,12.0,.43,spec["body"],14,colors["muted"])
        items=spec.get("insights",[])
        pitch=min(2.05,5.12/max(1,len(items)))
        for index,item in enumerate(items):
            y=1.55+index*pitch
            pts=16 if units(item)>28 else 18
            add_text(slide,f"slot.body.{index+1}",8.98,y,insight_width(item,pts),pitch-.04,item,pts,colors["accent"] if index==0 else colors["text"],index==0)
    elif kind == "closing":
        add_text(slide, "slot.subtitle", 0.85, 1.6, 11.5, 1.0, spec.get("subtitle", ""), 22, colors["text"])
        for index, item in enumerate(spec.get("nextSteps", [])):
            add_text(slide, f"slot.body.{index + 1}", 0.85, 3.0 + index * 0.8, 11.5, 0.7, item, 20, colors["text"])
        add_text(slide, "slot.contact", 0.85, 6.5, 11.5, 0.3, spec.get("contact", ""), 12, colors["muted"])

def new_report():
    # python-pptx retains the default template's 4:3 marker after resizing.
    deck=Presentation()
    deck.slide_width,deck.slide_height=Inches(40/3),Inches(7.5)
    deck._element.sldSz.set("type","screen16x9")
    return deck

def create_presentation(payload):
    deck = payload.get("deck")
    if not isinstance(deck, dict) or not isinstance(deck.get("slides"), list) or not deck["slides"]:
        raise ValueError("deck.slides required")
    slides = paginate(deck["slides"])
    position=2 if slides[0]["type"]=="cover" else 1
    if slides[-1]["type"]=="closing":position=min(position,len(slides)-1)
    slides[position:position]=payload.get("pictures",[])
    if len(slides)>20:raise EngineError("PAGINATION_LIMIT")
    prs = new_report()
    for index, slide_spec in enumerate(slides, start=1):
        add_report_slide(prs, slide_spec, index)
    initialize_properties(prs, slides[0].get("title"))
    save_presentation(prs, payload["outputPath"])
    return [
        f"pptx.createPresentation: generated {len(slides)} slide(s)",
        "请按实际页码核对标题、单位及图表。",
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


def _discussion_blocks(section, fields, labels, headings):
    """Keep the first occurrence of each native grid in the author's field order."""
    title = section["title"]
    blocks, grids = [], {}
    for entry in section["fields"]:
        key = entry["key"]
        value = fields[key].strip().replace("\n", "  ")
        if not value:
            continue
        match = re.fullmatch(r"(.+)_r(\d+)c(\d+)", key)
        if match:
            ident, row, col = match.groups()
            if ident not in grids:
                grids[ident] = {}
                blocks.append(grids[ident])
            grids[ident][int(row), int(col)] = (key, entry["label"].split("·")[-1].strip(), value)
        else:
            blocks.append((key, labels.get(key, entry["label"]), value))
    for i, cells in enumerate(blocks):
        if not isinstance(cells, dict):
            continue
        rows = sorted({r for r, c in cells})
        cols = sorted({c for r, c in cells})
        if len(cells) == 1:
            blocks[i] = next(iter(cells.values()))
            continue
        names = [next(v[1] for (r,c),v in cells.items() if c==col) for col in cols]
        for j, name in enumerate(names):
            if name=="季度" and all(not re.search(r"季度|[Qq][1-4]|年|月",cells.get((r,cols[j]),("","",""))[2]) for r in rows):
                names[j]="阶段"
        heading = next((headings[k] for k,_,_ in cells.values() if k in headings), None)
        columns = names if len(cols)>1 else ["原表行次", names[0]]
        matrix = [([] if len(cols)>1 else [str(r)])+[cells.get((r,c),("","","—"))[2] for c in cols] for r in rows]
        spec = dict(type="table", title=heading or re.sub(r"^产品规划 +[0-9]+/[0-9]+｜","",title),
                    columns=columns, rows=matrix)
        if any("—" in row for row in matrix):
            spec["note"] = "— 表示原材料未提供该项，不能据此判定为零或已完成。"
        blocks[i] = spec
    # A short introduction and its evidence belong together only if the whole
    # table still fits. Do not repeat the introduction on continuation pages.
    for i, spec in enumerate(blocks):
        if not isinstance(spec, dict):
            continue
        if i and isinstance(blocks[i-1],tuple) and (i==1 or not isinstance(blocks[i-2],tuple)):
            key, label, text = blocks[i-1]
            heading = headings.get(key, label)
            height = max(.48, .36*math.ceil(units(text)/48)+.08)
            candidate = dict(spec, body=text, layout="matrix", _lead_height=height,
                             _lead_heading=heading if heading!=spec["title"] else "")
            if height<=1.9 and _brief_grid(candidate):
                blocks[i-1], blocks[i] = None, candidate
                spec = candidate
        if i+2==len(blocks) and isinstance(blocks[i+1],tuple) and not spec.get("note"):
            key, label, text = blocks[i+1]
            heading = headings.get(key, label)
            note = text if heading==spec["title"] else heading + "  " + text
            candidate = dict(spec, note=note, layout="matrix")
            if units(note)<=90 and _brief_grid(candidate):
                blocks[i], blocks[i+1] = candidate, None
    return [b for b in blocks if b]


def discussion_presentation(payload, presentation=None):
    slots, sections = payload["slots"], payload["sections"]
    if len(slots) != len(sections):
        raise ValueError("discussion sections and fields differ")
    scenario = None
    if payload.get("templateId") in ("product-delivery-plan","product-launch-plan","product-progress-roadmap","rd-acceptance"):
        deck = presentation if presentation is not None else Presentation(io.BytesIO(base64.b64decode(payload["templateBase64"],validate=True)))
        scenario = _scenario_cover(deck, slots[0])
        titles = [slots[0]["title"]]
    else:
        deck, titles = new_report(), []
    def page(spec):
        titles.append(spec["title"])
        add_report_slide(deck, spec, len(deck.slides)+1, scenario)
        return deck.slides[-1]
    if not scenario:
        context = [v for k,v in slots[0].items() if k!="title" and v]
        page(dict(type="cover", title=slots[0]["title"], subtitle=" · ".join(context)))
    if payload.get("lead"):
        for spec in paginate([payload["lead"]]):page(spec)
    for picture in payload.get("pictures",[]):page(picture)
    gaps = []
    labels, headings = payload.get("labels") or {}, payload.get("headings") or {}
    def height(row):
        return .48 + .335 * math.ceil(units(row[2])/49) + .3 * (math.ceil(units(row[1])/47)-1)
    for i, (section, fields) in enumerate(zip(sections, slots)):
        missing = set(section["missing"])
        if missing:
            gaps.append((section["title"], [f["label"] for f in section["fields"] if f["key"] in missing]))
        if not i:
            continue
        groups = []
        for block in _discussion_blocks(section, fields, labels, headings):
            if isinstance(block, dict):
                groups.extend(paginate([block]))
                continue
            if (not groups or isinstance(groups[-1],dict) or len(groups[-1])>=4 or
                sum(map(height,groups[-1])) + height(block)>5.56):
                groups.append([])
            groups[-1].append(block)
        prior = None
        for batch in groups:
            if isinstance(batch,dict):
                page(batch)
                prior = batch["title"]
                continue
            raw = section["title"]
            title = re.sub(r"^产品规划 +[0-9]+/[0-9]+｜","产品规划｜",re.sub(r"^[0-9]+[.] +","",raw))
            if len(batch)==1 and raw.startswith("产品规划 ") and len(batch[0][1])<=16:
                title = "产品规划｜" + batch[0][1]
            title = next((headings[key] for key,_,_ in batch if key in headings),title)
            slide = page(dict(type="section", title=title+("（续）" if prior==title else "")))
            prior = title
            spare = max(0,5.56-sum(map(height,batch)))
            y = 1.27
            for n, (_, label, value) in enumerate(batch):
                label_height = .39 + .3*(math.ceil(units(label)/47)-1)
                h = height(batch[n]) + min(.63, spare/len(batch))
                add_text(slide, f"field.{n}.label", .51, y, 12.3, label_height, label, 17, "C7000B", True)
                body_height = min(6.97-y,h) - label_height
                points = 16 if height(batch[n])<=5.56 else 15
                add_text(slide, f"field.{n}.content", .51, y+label_height, 12.3, body_height, value, points, "222222")
                y += h
    if payload.get("flow"):page(payload["flow"])
    if payload.get("mode")=="previewTemplate":return titles
    initialize_properties(deck,slots[0]["title"])
    save_presentation(deck,payload["outputPath"])
    summary=[f"讨论稿共 {len(deck.slides)} 页。",f"未填字段涉及 {len(gaps)} 个章节，以下仅供编辑核对。"]
    return summary+[s+" · "+"、".join(labels) for s,labels in gaps]


def create_template_presentation(payload):
    data = base64.b64decode(payload["templateBase64"], validate=True)
    if len(data) > payload["maxFileBytes"]:
        raise ValueError("template exceeds file size limit")
    presentation = Presentation(io.BytesIO(data))
    slot_pages = payload["slots"]
    if payload.get("presentationMode") == "discussion":
        return discussion_presentation(payload, presentation)
    if len(presentation.slides) != len(slot_pages):
        raise ValueError("template page count differs from catalog")
    sections = payload.get("sections",[])
    initialize_properties(presentation, slot_pages[0].get("title") if slot_pages else "")
    gaps = []
    for i,(slide, slots) in enumerate(zip(presentation.slides, slot_pages)):
        if sections and sections[i]["missing"]:
            missing=set(sections[i]["missing"])
            labels=[f["label"] for f in sections[i]["fields"] if f["key"] in missing]
            slide.notes_slide.notes_text_frame.text = "待补资料（本页空白项）" + chr(10) + chr(10).join(labels)
            gaps.append(f"第{i+1}页 {len(labels)}项")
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
    if payload.get("flow"):
        add_report_slide(presentation,payload["flow"],len(presentation.slides)+1)
    save_presentation(presentation, payload["outputPath"])
    result=[f"已使用「{payload['templateName']}」模板，生成 {len(presentation.slides)} 页可编辑 PPT"]
    if gaps:
        result.append("空白字段保留在原位置，逐页备注列出缺项。" + "、".join(gaps))
    return result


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
    from docx.shared import RGBColor as WordRGB
    for name in ("Title","Heading 1","Heading 2","Heading 3","Normal"):
        style=document.styles[name]
        style.font.color.rgb=WordRGB.from_string("192C43" if name!="Normal" else "222C37")
        if name.startswith("Heading"):
            style.font.size=WordPt({"Heading 1":16,"Heading 2":14,"Heading 3":12}[name])
            style.paragraph_format.space_before=WordPt(13)
            style.paragraph_format.space_after=WordPt(6)
            style.paragraph_format.keep_with_next=True
    document.styles["Normal"].font.size = WordPt(11)
    document.styles["Normal"].paragraph_format.space_after = WordPt(8)
    document.styles["Normal"].paragraph_format.line_spacing = 1.2
    initialize_properties(document, spec["title"])
    footer = section.footer.paragraphs[0]
    footer.alignment=2
    page_field = OxmlElement("w:fldSimple")
    page_field.set(qn("w:instr"),"PAGE")
    footer._p.append(page_field)
    import unicodedata
    # Keep short titles on one line within the 17 cm printable width.
    units = sum(1 if unicodedata.east_asian_width(c) in "WFA" else 0.6 for c in spec["title"])
    title = document.add_heading(spec["title"], level=0)
    title.paragraph_format.keep_together = True
    title.paragraph_format.keep_with_next = True
    for run in title.runs:
        run.font.size = WordPt(min(24, max(18, int(440 / max(1, units)))))
    document.styles["Normal"].paragraph_format.widow_control = True
    for block in spec["blocks"]:
        kind = block["type"]
        if kind == "paragraph":
            document.add_paragraph(block["text"])
        elif kind == "heading":
            document.add_heading(block["text"], level=block["level"])
        elif kind == "table":
            # Word and LibreOffice may fuse adjacent tables and repeat the wrong header.
            if len(document._element.body)>1 and document._element.body[-2].tag==qn("w:tbl"):
                spacer=document.add_paragraph()
                spacer.paragraph_format.space_after=WordPt(0)
                spacer.paragraph_format.line_spacing=WordPt(5)
            table = document.add_table(rows=1, cols=len(block["columns"]))
            table.style = "Table Grid"
            table.autofit=False
            shares=column_shares(block["columns"],block["rows"])
            for col,width in zip(table.columns,shares):col.width=Cm(16.96*width)
            repeat_header = OxmlElement("w:tblHeader")
            header = table.rows[0]._tr.get_or_add_trPr()
            header.append(OxmlElement("w:cantSplit"))
            header.append(repeat_header)
            for cell, value in zip(table.rows[0].cells, block["columns"]):
                cell.text = value
                cell.paragraphs[0].paragraph_format.keep_with_next = True
                for run in cell.paragraphs[0].runs:
                    run.bold = True
            for values in block["rows"]:
                row = table.add_row()
                if all(sum(max(1,math.ceil(len(line)/max(1,int(43*w)))) for line in v.split("\n"))<38 for w,v in zip(shares,values)):
                    row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
                for cell, value in zip(row.cells, values):
                    cell.text = value
            for i,row in enumerate(table.rows):
                for cell,width in zip(row.cells,shares):
                    cell.width=Cm(16.96*width)
                    bg=OxmlElement("w:shd")
                    bg.set(qn("w:fill"),"244767" if not i else "F0F5F9" if i%2==0 else "FFFFFF")
                    cell._tc.get_or_add_tcPr().append(bg)
                    for para in cell.paragraphs:
                        para.paragraph_format.space_before=WordPt(5)
                        para.paragraph_format.space_after=WordPt(5)
                        for run in para.runs:
                            run.font.size=WordPt(10 if len(shares)<7 else 9)
                            if not i:run.font.color.rgb=WordRGB.from_string("FFFFFF")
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


def replace_span(group, start, end, replacement_text):
    offset = 0
    for node in group:
        original = node.text or ""
        limit = offset + len(original)
        if offset < end and start < limit:
            before = original[:max(0, start - offset)]
            after = original[max(0, end - offset):]
            inserted = replacement_text if offset <= start else ""
            node.text = before + inserted + after
            if hasattr(node, "set") and node.text and (node.text[0].isspace() or node.text[-1].isspace()):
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
            # Sync only a property that mirrors the visible title, never an
            # independent catalog title. Keep unrelated ZIP members intact.
            heading = body.find(WORD + "p")
            def heading_text():
                if heading is None:
                    return ""
                style = heading.find(WORD + "pPr/" + WORD + "pStyle")
                if style is None or style.get(WORD + "val") != "Title":
                    return ""
                return "".join(node.text or "" for node in heading.iter(WORD + "t"))
            previous_title = heading_text()
            selections = {}
            changes = []
            for index, operation in enumerate(payload["operations"], 1):
                payload["_operation"] = index
                group, start, end = docx_find(body, operation["find"], operation.get("occurrence"))
                edits = selections.setdefault(group[0], [])
                if any(left < end and start < right for left, right, *_ in edits):
                    raise EngineError("DOCX_EDIT_CONFLICT", index)
                edits.append((start, end, group, replacement(operation, "replace")))
                changes.append(f"操作{index}，原文第{operation.get('occurrence',1)}处，{end-start}字改为{len(operation['replace'])}字")
            payload.pop("_operation", None)
            for edits in selections.values():
                for left, right, group, text in sorted(edits, reverse=True):
                    replace_span(group, left, right, text)
            document_xml = etree.tostring(root, encoding="UTF-8", xml_declaration=True)
            if len(document_xml) > xml_limit:
                raise DocxEditError("DOCX_EDIT_FORMAT")
            core_path = "docProps/core.xml"
            updated = {document_path: document_xml}
            if previous_title and previous_title != heading_text() and core_path in names:
                core = read_xml(source, core_path)
                title = core.find("{http://purl.org/dc/elements/1.1/}title")
                if title is not None and title.text == previous_title[:255]:
                    title.text = heading_text()[:255]
                    updated[core_path] = etree.tostring(core, encoding="UTF-8", xml_declaration=True)
            edited = io.BytesIO()
            with zipfile.ZipFile(edited, "w") as output:
                output.comment = source.comment
                for entry in entries:
                    content = updated[entry.filename] if entry.filename in updated else source.read(entry)
                    output.writestr(copy(entry), content)
    except (KeyError, zipfile.BadZipFile, etree.XMLSyntaxError, RuntimeError) as error:
        raise DocxEditError("DOCX_EDIT_FORMAT") from error
    write_atomic(edited.getvalue(), payload["outputPath"])
    return [f"docx.replaceText: replaced {len(payload['operations'])} selected occurrence(s)", *changes]


def replace_slide_text(slide, find, replace):
    # Older discussion decks used separate content frames for the same field.
    # Join only explicitly paired continuation labels from this renderer.
    shapes=list(all_shapes(slide.shapes))
    named={s.name:s for s in shapes if s.has_text_frame}
    groups=[]
    paired=set()
    prior=None
    for shape in shapes:
        match=re.fullmatch(r"field\.(\d+)\.content",shape.name)
        if not match or not shape.has_text_frame:continue
        head=named.get("field."+match[1]+".label")
        label=head.text if head is not None else ""
        frame=shape.text_frame
        runs=list(matching_runs(frame.paragraphs[0]))
        if not label or len(frame.paragraphs)!=1 or len(runs)!=1:
            prior=None
            continue
        if prior and label==prior+"（续）":groups[-1].append((shape,runs[0]))
        else:groups.append([(shape,runs[0])])
        prior=label.removesuffix("（续）")
    count=0
    for group in groups:
        if len(group)<2:continue
        combined="".join(r.text for _,row in group for r in row)
        matches=list(re.finditer(re.escape(find),combined))
        if not matches:continue
        runs=[r for shape,row in group for r in row]
        for match in reversed(matches):replace_span(runs,match.start(),match.end(),replace)
        paired.update(id(shape) for shape,_ in group)
        count+=len(matches)
    return count+sum(replace_shape_text(shape,find,replace) for shape in shapes if id(shape) not in paired)

def apply_operations(payload):
    prs = Presentation(io.BytesIO(base64.b64decode(payload["inputBase64"], validate=True)))
    old_title = prs.core_properties.title
    mirror = None
    if old_title and len(prs.slides):
        mirror = next((shape for shape in all_shapes(prs.slides[0].shapes)
                       if shape.has_text_frame and shape.text[:255] == old_title), None)
    summary = []
    for number, op in enumerate(payload["operations"], 1):
        payload["_operation"] = number
        op_type = op.get("type")
        if op_type == "pptx.replaceText":
            find = read_text(op.get("find"), "find")
            replace = replacement(op,"replace")
            count = 0
            for slide in target_slides(prs, op):
                count += replace_slide_text(slide,find,replace)
            if not count: raise EngineError("PPT_NOT_FOUND", number)
            summary.append(f"pptx.replaceText: replaced {count} occurrence(s)")
        elif op_type == "pptx.fillShapes":
            shapes = op.get("shapes")
            if not shapes:
                raise EngineError("SHAPES_REQUIRED")
            fill_named_shapes(target_slides(prs, op), shapes, set())
            summary.append(f"pptx.fillShapes: filled {len(shapes)} shape(s)")
        elif op_type == "pptx.addSlideFromLayout":
            add_populated_slide(prs, op)
            summary.append("pptx.addSlideFromLayout: added 1 slide")
        else:
            raise ValueError("unsupported pptx operation: " + str(op_type))
    if mirror is not None and mirror.text[:255] != old_title:
        prs.core_properties.title = mirror.text[:255]
    save_presentation(prs, payload["outputPath"])
    return summary

if __name__ == '__main__':
    try:
        payload = json.load(sys.stdin)
        if payload.get("mode") == "previewTemplate":
            full = payload["presentationMode"] == "full"
            slots=payload["slots"]
            blank=[i+1 for i,s in enumerate(slots) if s and not any(s.values())]
            fixed=[i+1 for i,s in enumerate(slots) if not s]
            sections=payload["sections"]
            titles=([s["title"] for s in sections]+([payload["flow"]["title"]] if payload.get("flow") else [])) if full else discussion_presentation(payload)
            print(json.dumps(dict(mode=payload["presentationMode"],pages=titles,pageCount=len(titles),
                  withContent=len(titles)-(len(blank) if full else 0),blankPages=blank if full else [],
                  fullTemplateBlankPages=blank,staticPages=fixed if full else [],omittedFields=sum(len(s["missing"]) for s in sections),
                  scope="页数含封面，空白指整页业务字段均未填，不含目录和固定页。未核验内容真实性。"),ensure_ascii=False))
            sys.exit(0)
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
        print(json.dumps({"ok":True, "summary":summary,"digest":payload["_digest"]}, ensure_ascii=False))
    except EngineError as exc:
        print(json.dumps({"ok":False,"code":exc.code,"operation":exc.operation or payload.get("_operation")}))
        sys.exit(2)
    except FileExistsError:
        print(json.dumps({"ok":False, "code":"OUTPUT_EXISTS"}))
        sys.exit(2)
    except DocxEditError as exc:
        print(json.dumps({"ok": False, "code": str(exc), "operation": payload.get("_operation")}, ensure_ascii=False))
        sys.exit(2)
    except Exception as exc:
        code = "LAYOUT_INVALID" if "layout" in str(exc) else "OFFICE_ENGINE"
        print(json.dumps({"ok":False, "code":code, "operation":payload.get("_operation") if "payload" in globals() else None}))
        sys.exit(2)
