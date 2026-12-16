"""Make a blank Pebble Geo template by clearing data cells at XML level
(keeps protection, styles, x14 data validations, PG flag in PROJ!A24)."""
import sys, re, zipfile
src, dst = sys.argv[1], sys.argv[2]
zin = zipfile.ZipFile(src)
wbx = zin.read('xl/workbook.xml').decode()
rels = zin.read('xl/_rels/workbook.xml.rels').decode()
rid2t = dict(re.findall(r'Id="(rId\d+)"[^>]*Target="([^"]+)"', rels))
rid2t.update({a: b for b, a in re.findall(r'Target="([^"]+)"[^>]*Id="(rId\d+)"', rels)})
sheets = {re.sub('&gt;', '>', re.sub('&lt;', '<', n)): 'xl/' + rid2t[r] for n, r in re.findall(r'<sheet name="([^"]+)" sheetId="\d+" r:id="(rId\d+)"', wbx)}
skip = {'>>> INSTRUCTIONS <<<', 'Data Validation Lists'}
cell_re = re.compile(r'<c r="([A-Z]+)(\d+)"([^>]*?)(/>|>(.*?)</c>)', re.S)
def clear(xml, rowmin, colfilter):
    def f(m):
        col, row, attrs, body = m.group(1), int(m.group(2)), m.group(3), m.group(5)
        if row < rowmin or not colfilter(col, row) or body is None or '<f' in body:
            return m.group(0)
        attrs = re.sub(r'\s+t="[^"]*"', '', attrs)
        return f'<c r="{col}{row}"{attrs}/>'
    return cell_re.sub(f, xml)
out = {}
for name, path in sheets.items():
    if name in skip: continue
    xml = zin.read(path).decode()
    if name == 'PROJ':
        xml = clear(xml, 5, lambda c, r: c == 'C' and 5 <= r <= 11)
    else:
        xml = clear(xml, 11 if name == 'LOCA' else 10, lambda c, r: c != 'A')
    out[path] = xml
zout = zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED)
for item in zin.infolist():
    data = out[item.filename].encode() if item.filename in out else zin.read(item.filename)
    zout.writestr(item, data)
zout.close()
print('sheets cleared', len(out))
