/* สร้างไฟล์ Excel พร้อมรูป โดยไม่ใช้ไลบรารีภายนอก
   sheets: [{name, cols:[ความกว้าง], rows:[[ค่า|{v,s}]], heights:{แถว:pt}, images:[{row,col,data,w,h}], freeze:[คอลัมน์,แถว]}] */
(function (root) {
  "use strict";
  const enc = new TextEncoder(), X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = d => { let c = -1; for (let i = 0; i < d.length; i++) c = T[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const col = n => { let s = ""; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };

  function zip(files) {
    const parts = [], cen = []; let off = 0;
    for (const [name, body] of files) {
      const n = enc.encode(name), d = typeof body === "string" ? enc.encode(body) : body, c = crc(d);
      const mk = (len, sig) => { const b = new DataView(new ArrayBuffer(len)); b.setUint32(0, sig, true); return b; };
      const h = mk(30, 0x04034b50); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x5b21, true); h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
      const e = mk(46, 0x02014b50); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x800, true); e.setUint16(14, 0x5b21, true); e.setUint32(16, c, true); e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, off, true);
      parts.push(h.buffer, n, d); cen.push(e.buffer, n); off += 30 + n.length + d.length;
    }
    const size = cen.reduce((s, b) => s + (b.byteLength), 0), z = new DataView(new ArrayBuffer(22));
    z.setUint32(0, 0x06054b50, true); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, size, true); z.setUint32(16, off, true);
    return new Blob([...parts, ...cen, z.buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  function build(sheets) {
    const f = [], R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", P = "http://schemas.openxmlformats.org/package/2006/relationships", M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    let ct = "", img = 0;
    sheets.forEach((s, i) => {
      const k = i + 1, has = s.images && s.images.length;
      ct += `<Override PartName="/xl/worksheets/sheet${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;
      let x = X + `<worksheet xmlns="${M}" xmlns:r="${R}"><sheetViews><sheetView workbookViewId="0">`;
      if (s.freeze) x += `<pane xSplit="${s.freeze[0]}" ySplit="${s.freeze[1]}" topLeftCell="${col(s.freeze[0])}${s.freeze[1] + 1}" activePane="bottomRight" state="frozen"/>`;
      x += `</sheetView></sheetViews><cols>${s.cols.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>`;
      s.rows.forEach((r, y) => {
        const ht = s.heights && s.heights[y];
        x += `<row r="${y + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ""}>`;
        r.forEach((c, z) => {
          const o = c !== null && typeof c === "object" ? c : { v: c }, ref = col(z) + (y + 1), st = ` s="${o.s || 0}"`;
          if (o.v === null || o.v === undefined || o.v === "") { if (o.s) x += `<c r="${ref}"${st}/>`; }
          else if (typeof o.v === "number") x += `<c r="${ref}"${st}><v>${o.v}</v></c>`;
          else x += `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(o.v)}</t></is></c>`;
        });
        x += "</row>";
      });
      x += "</sheetData>" + (has ? '<drawing r:id="rId1"/>' : "") + "</worksheet>";
      f.push([`xl/worksheets/sheet${k}.xml`, x]);
      if (has) {
        ct += `<Override PartName="/xl/drawings/drawing${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`;
        f.push([`xl/worksheets/_rels/sheet${k}.xml.rels`, X + `<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/drawing" Target="../drawings/drawing${k}.xml"/></Relationships>`]);
        let d = X + `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}">`, rel = "";
        s.images.forEach((m, j) => {
          img++;
          f.push([`xl/media/image${img}.jpeg`, m.data]);
          rel += `<Relationship Id="rId${j + 1}" Type="${R}/image" Target="../media/image${img}.jpeg"/>`;
          const cx = Math.round(m.w * 9525), cy = Math.round(m.h * 9525);
          d += `<xdr:oneCellAnchor><xdr:from><xdr:col>${m.col}</xdr:col><xdr:colOff>28575</xdr:colOff><xdr:row>${m.row}</xdr:row><xdr:rowOff>28575</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${j + 2}" name="name${j + 1}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${j + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`;
        });
        f.push([`xl/drawings/drawing${k}.xml`, d + "</xdr:wsDr>"], [`xl/drawings/_rels/drawing${k}.xml.rels`, X + `<Relationships xmlns="${P}">${rel}</Relationships>`]);
      }
    });
    // รูปแบบ: 0 ปกติ, 1 หัวตาราง, 2 กึ่งกลาง, 3 เขียว (ถูก), 4 ทศนิยม 2, 5 ตัวหนา
    const styles = X + `<styleSheet xmlns="${M}"><fonts count="2"><font><sz val="11"/><name val="Tahoma"/></font><font><b/><sz val="11"/><name val="Tahoma"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFC9D8B8"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE4EDDA"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf fillId="3" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="2" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`;
    f.unshift(
      ["[Content_Types].xml", X + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ct}</Types>`],
      ["_rels/.rels", X + `<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ["xl/workbook.xml", X + `<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
      ["xl/_rels/workbook.xml.rels", X + `<Relationships xmlns="${P}">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
      ["xl/styles.xml", styles]);
    return zip(f);
  }
  root.XLSX = { build };
})(typeof window !== "undefined" ? window : globalThis);
