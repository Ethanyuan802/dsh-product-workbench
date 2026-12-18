"""Exercise the same JSON boundary with the packaged interpreter; no user files."""
import base64, hashlib, io, json, os, pathlib, subprocess, sys, tempfile, zipfile
from docx import Document
from pptx import Presentation
from pptx.enum.text import MSO_ANCHOR
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor

engine = pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else pathlib.Path(__file__).resolve().parents[1]/'assets/office_engine.py'
if not __debug__ or not sys.flags.isolated or not sys.flags.utf8_mode:
    raise RuntimeError('Regression requires isolated Python and UTF-8')
passed=[]
def encode(obj):
    if isinstance(obj,bytes): return base64.b64encode(obj).decode()
    buffer=io.BytesIO()
    obj.save(buffer)
    return encode(buffer.getvalue())

def run(mode,name,expect=None,**kwargs):
    path=root/name
    before=path.read_bytes() if path.exists() else None
    payload=dict(mode=mode,outputPath=str(path),maxFileBytes=20*1024**2,receiptVersion=2)
    payload.update(kwargs)
    proc=subprocess.run([sys.executable,'-I','-B','-X','utf8',str(engine)],input=json.dumps(payload,ensure_ascii=False).encode(),capture_output=True,timeout=25)
    lines=proc.stdout.decode().splitlines()
    assert lines,(name,proc.stderr)
    receipt=json.loads(lines[-1])
    if expect:
        assert proc.returncode!=0,(name,receipt)
        assert receipt.get('code')==expect,(name,receipt,expect)
        assert (path.read_bytes() if path.exists() else None)==before
        return receipt
    assert proc.returncode==0 and receipt.get('ok'),(name,receipt)
    assert json.loads(lines[0])['prepared']==receipt['digest']==hashlib.sha256(path.read_bytes()).hexdigest()
    assert json.loads(lines[0])['bytes']==path.stat().st_size
    if "summary" in kwargs:
        assert receipt["summary"]==kwargs["summary"]
    if name=='单项讨论稿.pptx':
        assert '产品规划 1/4｜背景与分析 · 市场数据' in receipt['summary']
    if name=='批量.docx':
        assert receipt['summary'][1:]==['操作1，原文第1处，2字改为2字','操作2，原文第2处，2字改为2字']
    return path

def make():
    prs=Presentation()
    for _ in range(2):
        slide=prs.slides.add_slide(prs.slide_layouts[6])
        b=slide.shapes.add_textbox(*[Inches(1)]*4)
        b.name='标题'
        p=b.text_frame.paragraphs[0]
        for i,text in enumerate(['初稿及初','稿结尾']):
            r=p.add_run();r.text=text;r.font.size=Pt(24-2*i);r.font.bold=i==0
            r.font.color.rgb=RGBColor(38+i,52,75)
        t=slide.shapes.add_table(1,1,*[Inches(2)]*4)
        t.table.cell(0,0).text='初稿'
        g=slide.shapes.add_group_shape();g.shapes.add_textbox(*[Inches(3)]*4).text='初稿'
    return prs

def edits(mode,name,src,ops,expect=None):
    return run(mode,name,expect,inputBase64=encode(src),operations=ops)

with tempfile.TemporaryDirectory() as folder:
    root=pathlib.Path(folder)/'工作区（验收） 🌤'
    root.mkdir()
    src=Document()
    src.core_properties.author="原文档作者"
    for i in range(3):src.add_paragraph(str(i+1)+' 待定')
    word=[dict(type='docx.replaceText',find='待定',replace='通过',occurrence=n) for n in (1,2)]
    doc=Document(edits('editDocument','批量.docx',src,word))
    assert doc.core_properties.author=="原文档作者"
    assert [p.text for p in doc.paragraphs]==['1 通过','2 通过','3 待定']
    for bad,code in [(dict(word[0],find='不存在'),'DOCX_EDIT_NOT_FOUND'),
                     (dict(word[0],find='待定',occurrence=2,replace=None),'TEXT_REQUIRED')]:
        error=edits('editDocument','无效词.docx',src,[word[0],bad],code)
        assert error.get('operation')==2
    edits('editDocument','冲突.docx',src,word[:1]*2,'DOCX_EDIT_CONFLICT')
    p=src.add_paragraph();p.add_run('先改');p.add_run('甲乙后').bold=True;p.add_run('改丙丁')
    ops=[dict(type='docx.replaceText',find=f,replace=v) for f,v in [('先改甲','一'),('改丙丁','九个字的内容扩写测试')]]
    second=Document(edits('editDocument','混排.docx',src,ops))
    assert second.paragraphs[-1].text=='一乙后九个字的内容扩写测试'
    assert second.paragraphs[-1].runs[1].bold
    prs=make()
    prs.core_properties.author="原演示作者"
    op=dict(type='pptx.replaceText',find='初稿',replace='定稿')
    def ppt(name,ops,expect=None):
        return edits('editPresentation',name+'.pptx',prs,ops,expect)
    result=Presentation(ppt('全稿',[op]))
    assert result.core_properties.author=="原演示作者"
    for slide in result.slides:
        h,t,g=slide.shapes
        assert h.text=='定稿及定稿结尾' and t.table.cell(0,0).text=='定稿' and g.shapes[0].text=='定稿'
        runs=h.text_frame.paragraphs[0].runs
        for i in (0,1):
            assert runs[i].font.size.pt==24-i*2 and runs[i].font.bold==(i==0)
            assert runs[i].font.color.rgb==RGBColor(38+i,52,75)
    passed.append('edit-styles')
    for bad in [{},dict(replace=None),dict(replace=100),dict(replace=' ')]:
        receipt=ppt('无效',[op,dict(type='pptx.replaceText',find='结尾',**bad)],'TEXT_REQUIRED')
        assert receipt['operation']==2
    assert Presentation(ppt('数字',[dict(op,replace='100')])).slides[0].shapes[0].text=='100及100结尾'
    assert Presentation(ppt('显式删字',[dict(op,replace='')])).slides[0].shapes[0].text=='及结尾'
    fill=dict(type='pptx.fillShapes',shapes=[{'name':'标题','text':'新标题'}])
    ppt('同名',[fill],'SHAPE_AMBIGUOUS')
    ppt('无对象',[dict(fill,shapes=[{'name':'缺失','text':'值'}])],'SHAPE_NOT_FOUND')
    selected=Presentation(ppt('指定页',[dict(fill,slide=2)]))
    assert selected.slides[0].shapes[0].text=='初稿及初稿结尾' and selected.slides[1].shapes[0].text=='新标题'
    add=dict(type='pptx.addSlideFromLayout',title='标题',layout=6)
    ppt('无标题位',[add],'TITLE_MISSING')
    probe=Presentation()
    slide=probe.slides.add_slide(probe.slide_layouts[1])
    title_name=slide.shapes.title.name
    body_name=next(s.name for s in slide.placeholders if s!=slide.shapes.title and s.has_text_frame)
    for field,value in [('title',2026),('title','   '),('body',['结果'])]:
        invalid=dict(add,layout=1,body='正文')
        invalid[field]=value
        assert ppt('漏填',[op,invalid],'TEXT_REQUIRED')['operation']==2
    for name in (title_name,body_name):
        conflicting=dict(add,layout=1,body='正文',shapes=[{'name':name,'text':'覆盖'}])
        assert ppt('位置冲突',[conflicting],'SHAPE_CONFLICT')['operation']==1
    ppt('重复对象',[dict(fill,slide=1,shapes=fill['shapes']*2)],'SHAPE_CONFLICT')
    ppt('全空页',[dict(type=add['type'],layout=1,shapes=[dict(name=title_name,text='')])],'EMPTY_SLIDE')
    both=Presentation(ppt('保留标题',[dict(add,layout=1,shapes=[dict(name=body_name,text='正文')])]))
    assert both.slides[-1].shapes.title.text=='标题' and any(s.text=='正文' for s in both.slides[-1].placeholders)
    assert Presentation(ppt('新页',[dict(add,layout=1)])).slides[-1].shapes.title.text=='标题'
    for ops in [[dict(op,find='没命中')],[op,dict(op,find='没命中')]]:
        ppt('零命中',ops,'PPT_NOT_FOUND')
    ppt('全稿',[op],'OUTPUT_EXISTS')
    run('createDocument','样本.docx',document={'title':'中文（测试）','blocks':[dict(type='table',columns=['ID','验证'],rows=[['A1','通过']])]})
    doc=Document(root/'样本.docx')
    assert all(c.paragraphs[0].paragraph_format.keep_with_next for c in doc.tables[0].rows[0].cells)
    assert doc.paragraphs[0].paragraph_format.keep_together and doc.paragraphs[0].runs[0].font.size.pt == 24
    assert doc.tables[0].cell(1,1).text=='通过' and 'cantSplit' in doc.tables[0].rows[1]._tr.xml
    footer='下一阶段按计划复核。'
    note='请按实际记录核对数据。' * 9
    ppt_path=run('createPresentation','生成.pptx',deck={'themeId':'pm-report-v1','slides':[
        dict(type='cover',title='验收用例'),
        dict(type='flow',title='工作计划',steps=[dict(actor=a,action=b) for a,b in [('甲','整理'),('乙','复核'),('丙','归档')]],exception=footer),
        dict(type='table',title='记录',columns=['序号','状态'],rows=[[str(i),'已记录'] for i in range(1,7)],note=note),
        dict(type='chart-with-insights',title='同期业务量',body='本期仅统计已办理业务。',chart=dict(kind='bar',x=['甲','乙'],series=[dict(name='办理量（件）',values=[22,31])]),insights=['乙地办理量较高','仅限本期业务'])]})
    generated=Presentation(ppt_path)
    assert any('验收用例' in getattr(s,'text','') for s in generated.slides[0].shapes)
    assert next(s.text for s in generated.slides[1].shapes if s.name=='flow.exception')==footer
    shapes={s.name:s for s in generated.slides[2].shapes}
    grid,caption=shapes['slot.table'],shapes['slot.note']
    assert all(c.vertical_anchor==MSO_ANCHOR.MIDDLE for c in grid.table.iter_cells())
    assert caption.text==note and caption.text_frame.paragraphs[0].runs[0].font.size==Pt(14)
    assert grid.top+grid.height<caption.top and caption.top+caption.height<=shapes['slot.footer.pageNumber'].top
    assert caption.left>=0 and caption.left+caption.width<=generated.slide_width and caption.height>=Pt(40)
    chartpage={s.name:s for s in generated.slides[3].shapes}
    assert generated.slide_width*9==generated.slide_height*16 and generated._element.sldSz.get('type')=='screen16x9'
    assert chartpage['slot.body.1'].text_frame.paragraphs[0].runs[0].font.bold
    assert not chartpage['slot.body.2'].text_frame.paragraphs[0].runs[0].font.bold
    assert chartpage['slot.chart.main'].chart.plots[0].data_labels.font.size==Pt(15)
    ctx=chartpage['slot.chart.context']
    assert ctx.text=='本期仅统计已办理业务。'
    assert ctx.top+ctx.height<=chartpage['slot.footer.pageNumber'].top
    assert chartpage['slot.chart.main'].top+chartpage['slot.chart.main'].height<ctx.top
    lead='客户批量订购时，部分订单在提交后才发现资源不足。'
    take='提前核查资源后，客户可在下单前调整配置。'
    variants=['matrix','comparison','ledger','timeline','evidence']
    reports=[dict(type='table',title='开通体验改进',body=lead,columns=['阶段','检查项'],rows=[['选配','库存'],['受理','数量']],layout=v,note=take) for v in variants]
    reports.append(dict(type='flow',title='开通流程',body=lead,steps=[dict(actor='销售',action='确认客户需求'),dict(actor='支撑',action='核查可用容量')],exception=take))
    files=Presentation(run('createPresentation','分场景汇报.pptx',deck={'themeId':'pm-report-v1','slides':reports}))
    assert len(files.slides)==len(reports)
    for idx,variant in enumerate(variants):
        slots={s.name:s for s in files.slides[idx].shapes}
        t=slots['slot.table']
        assert t.has_table and slots['slot.note'].text==take and slots['slot.body.1'].text==lead
        assert t.table.cell(0,1).text==('选配' if variant=='timeline' else '检查项')
        assert t.left+t.width<=slots['slot.note'].left if variant=='evidence' else t.top+t.height<=slots['slot.note'].top
    pathslots={s.name:s for s in files.slides[-1].shapes}
    assert pathslots['flow.exception'].text==take and 'chevron' in pathslots['step.1.actor']._element.xml
    section='产品规划 1/4｜背景与分析'
    reduced=Presentation(run('createTemplatePresentation','单项讨论稿.pptx',
        presentationMode='discussion',templateName='产品规划',templateBase64=encode(make()),
        slots=[dict(title='单项讨论'),dict(customer='只提供客户需求',market='')],
        sections=[dict(title='封面',fields=[],missing=[]),
                  dict(title=section,fields=[dict(key='customer',label='客户需求'),dict(key='market',label='市场数据')],missing=['market'])]))
    assert len(reduced.slides)==2
    visible=[[getattr(shape,'text','') for shape in slide.shapes] for slide in reduced.slides]
    assert '产品规划｜客户需求' in visible[1] and '只提供客户需求' in visible[1]
    assert not any('1/4' in text or '市场数据' in text for page in visible for text in page)
    assert not any(s.has_notes_slide and s.notes_slide.notes_text_frame.text for s in reduced.slides)
    with zipfile.ZipFile(root/'单项讨论稿.pptx') as z:
        assert not any(b'customer' in z.read(n) or '市场数据'.encode() in z.read(n) for n in z.namelist() if n.startswith('ppt/notesSlides/'))
    from datetime import datetime, timezone
    for name, title in [('样本.docx','中文（测试）'), ('生成.pptx','验收用例'), ('单项讨论稿.pptx','单项讨论')]:
        path=root/name
        props=(Document(path) if name.endswith('.docx') else Presentation(path)).core_properties
        assert props.title==title and not any((props.author, props.last_modified_by, props.comments))
        assert props.created==props.modified and abs((datetime.now(timezone.utc)-props.created.replace(tzinfo=timezone.utc)).total_seconds())<300
        with zipfile.ZipFile(path) as z:
            assert "docProps/app.xml" not in z.namelist()
            assert not any(n.startswith("docProps/thumbnail") for n in z.namelist())
    for ext, reader, obj, mode, title in [
            ('docx',Document,doc,'editDocument','中文（测试）'),
            ('pptx',Presentation,Presentation(ppt_path),'editPresentation','验收用例')]:
        obj.core_properties.author='保留作者'
        change=[dict(type=ext+'.replaceText',find=title,replace='交付版')]
        for original, expected in [(title,'交付版'),('台账索引','台账索引')]:
            obj.core_properties.title=original
            changed=reader(edits(mode,expected+'.'+ext,obj,change)).core_properties
            assert changed.title==expected and changed.author=='保留作者'
    passed.append('native-ooxml')
    run('createPresentation','超限.pptx','OUTPUT_LIMIT',maxFileBytes=12,deck={'themeId':'pm-report-v1','slides':[{'type':'cover','title':'验收用例'}]})
    import xlsxwriter
    stream=io.BytesIO()
    with xlsxwriter.Workbook(stream) as workbook:workbook.add_worksheet().write('A1','指标')
    probe='中文 & English （复核） 🌤'
    saved=run('writeWorkbook',probe+'.xlsx',bufferBase64=encode(stream.getvalue()),summary=[probe])
    assert saved.name==probe+'.xlsx' and saved.read_bytes()==stream.getvalue()
    passed.append('unicode-receipt')
    run('writeWorkbook','截断.xlsx','INVALID_FILE',bufferBase64=encode(stream.getvalue()[:-100]))
    run('writeWorkbook','错配.xlsx','INVALID_FILE',bufferBase64=encode(src))
    passed.append('reject-invalid')
    # Offline runner addition. Retry the exact rejected path, then reject overwrite.
    recovered=run('writeWorkbook','截断.xlsx',bufferBase64=encode(stream.getvalue()))
    assert recovered.read_bytes()==stream.getvalue()
    with zipfile.ZipFile(recovered) as book:
        assert book.testzip() is None and '指标' in book.read('xl/sharedStrings.xml').decode('utf-8')
    run('writeWorkbook','截断.xlsx','OUTPUT_EXISTS',bufferBase64=encode(stream.getvalue()))
    passed.append('retry-collision')
    assert not list(root.glob('*.tmp'))


if sys.platform in ('darwin','win32'):
    import concurrent.futures, errno, runpy, unittest.mock
    publish=runpy.run_path(str(engine))['publish_new']
    with tempfile.TemporaryDirectory() as folder:
        base=pathlib.Path(folder)
        def race(i):
            source=base/str(i)
            source.write_text(str(i))
            try: publish(source,base/'同名')
            except FileExistsError: return None
            return str(i)
        for fallback in (False,True):
            link=os.link
            patch=unittest.mock.patch('os.link',side_effect=OSError(errno.ENOTSUP,'unsupported') if fallback else link)
            with patch,concurrent.futures.ThreadPoolExecutor(8) as pool:
                winners=[r for r in pool.map(race,range(16)) if r is not None]
                assert winners==[(base/'同名').read_text()]
                assert race(18) is None and winners[0]==(base/'同名').read_text()
            (base/'同名').unlink()
            passed.append('race-fallback' if fallback else 'race-normal')
else:
    raise RuntimeError('No race coverage on this platform')
print(json.dumps(dict(suite='pm-office-v2',passed=passed,engineSha256=hashlib.sha256(engine.read_bytes()).hexdigest())))
