import { gunzipSync, gzipSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  CellData,
  CellImage,
  SheetData,
  SpreadsheetFormat,
  WorkbookData,
  colIndexToLabel,
  coordKey,
  coordToA1,
  formatCellValue,
  parseA1,
  parseCoordKey,
} from './types';
import { recalculateWorkbook } from './formulaEngine';

function extToMime(ext: string): string {
  const e = ext.toLowerCase();
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'bmp') return 'image/bmp';
  if (e === 'gif') return 'image/gif';
  if (e === 'webp') return 'image/webp';
  return 'image/png';
}

function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrlToBase64(dataUrl);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

export async function readImageFileAsCellImage(file: File): Promise<CellImage> {
  const extFromName = file.name.split('.').pop()?.toLowerCase() ?? '';
  const ext =
    extFromName === 'jpeg'
      ? 'jpg'
      : ['png', 'jpg', 'bmp', 'gif', 'webp'].includes(extFromName)
      ? extFromName
      : file.type.includes('jpeg')
      ? 'jpg'
      : file.type.includes('bmp')
      ? 'bmp'
      : file.type.includes('gif')
      ? 'gif'
      : file.type.includes('webp')
      ? 'webp'
      : 'png';
  const mime = file.type && file.type.startsWith('image/') ? file.type : extToMime(ext);

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  return { dataUrl, mime, ext, name: file.name };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getBounds(sheet: SheetData): { maxRow: number; maxCol: number } {
  let maxRow = 0;
  let maxCol = 0;
  for (const key of Object.keys(sheet.cells)) {
    const { row, col } = parseCoordKey(key);
    if (row > maxRow) maxRow = row;
    if (col > maxCol) maxCol = col;
  }
  return { maxRow, maxCol };
}

/* ============================================================================
 * 1. GNUMERIC (.gnumeric gzipped XML & .xml uncompressed)
 * ========================================================================== */

export function serializeGnumericXml(workbook: WorkbookData): string {
  const sheetBlocks = workbook.sheets
    .map((sheet) => {
      const { maxRow, maxCol } = getBounds(sheet);
      const cellEntries = Object.entries(sheet.cells)
        .sort(([a], [b]) => {
          const ca = parseCoordKey(a);
          const cb = parseCoordKey(b);
          return ca.row !== cb.row ? ca.row - cb.row : ca.col - cb.col;
        })
        .map(([key, cell]) => {
          const { row, col } = parseCoordKey(key);
          const raw = cell.raw;
          if (raw.startsWith('=')) {
            return `        <gnm:Cell Row="${row}" Col="${col}">${escapeXml(raw)}</gnm:Cell>`;
          }
          // Gnumeric ValueType: 20 = Boolean, 40 = Float/Int, 60 = String
          if (typeof cell.value === 'boolean') {
            return `        <gnm:Cell Row="${row}" Col="${col}" ValueType="20">${cell.value ? 'TRUE' : 'FALSE'}</gnm:Cell>`;
          }
          if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
            return `        <gnm:Cell Row="${row}" Col="${col}" ValueType="40">${cell.value}</gnm:Cell>`;
          }
          return `        <gnm:Cell Row="${row}" Col="${col}" ValueType="60">${escapeXml(raw)}</gnm:Cell>`;
        })
        .join('\n');

      const styleRegions = Object.entries(sheet.cells)
        .filter(([, cell]) => cell.style && (cell.style.bold || cell.style.italic || cell.style.numFormat))
        .map(([key, cell]) => {
          const { row, col } = parseCoordKey(key);
          const fmtMap: Record<string, string> = {
            general: 'General',
            number: '#,##0.00',
            currency: '$#,##0.00',
            percent: '0.0%',
            integer: '#,##0',
          };
          const fmt = fmtMap[cell.style?.numFormat ?? 'general'] ?? 'General';
          const bold = cell.style?.bold ? '1' : '0';
          const italic = cell.style?.italic ? '1' : '0';
          return `        <gnm:StyleRegion startCol="${col}" startRow="${row}" endCol="${col}" endRow="${row}">
          <gnm:Style Format="${escapeXml(fmt)}">
            <gnm:Font Bold="${bold}" Italic="${italic}">Sans</gnm:Font>
          </gnm:Style>
        </gnm:StyleRegion>`;
        })
        .join('\n');

      const colInfos = Object.entries(sheet.colWidths)
        .map(
          ([colIdx, width]) =>
            `        <gnm:ColInfo No="${colIdx}" Unit="${(width * 0.75).toFixed(2)}" />`
        )
        .join('\n');

      const imageObjects = Object.entries(sheet.cells)
        .filter(([, cell]) => Boolean(cell.image))
        .map(([key, cell]) => {
          const { row, col } = parseCoordKey(key);
          const a1 = coordToA1(row, col);
          const img = cell.image!;
          const b64 = dataUrlToBase64(img.dataUrl);
          return `        <gnm:SheetObjectImage ObjectBound="${a1}:${a1}" ObjectOffset="0 0 1 1">
          <Content image-type="${escapeXml(img.ext)}" size-bytes="${Math.floor((b64.length * 3) / 4)}">${b64}</Content>
        </gnm:SheetObjectImage>`;
        })
        .join('\n');

      return `    <gnm:Sheet DisplayFormulas="0" HideZero="0" HideGrid="0" HideColHeader="0" HideRowHeader="0">
      <gnm:Name>${escapeXml(sheet.name)}</gnm:Name>
      <gnm:MaxCol>${Math.max(maxCol, 15)}</gnm:MaxCol>
      <gnm:MaxRow>${Math.max(maxRow, 44)}</gnm:MaxRow>
      <gnm:Cols DefaultSizePts="64">${colInfos ? `\n${colInfos}\n      ` : ''}</gnm:Cols>
      <gnm:Rows DefaultSizePts="14.25" />
      <gnm:Styles>${styleRegions ? `\n${styleRegions}\n      ` : ''}</gnm:Styles>
      <gnm:Cells>${cellEntries ? `\n${cellEntries}\n      ` : ''}</gnm:Cells>${
        imageObjects ? `\n      <gnm:Objects>\n${imageObjects}\n      </gnm:Objects>` : ''
      }
    </gnm:Sheet>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gnm:Workbook xmlns:gnm="http://www.gnumeric.org/v10.dtd" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <gnm:Version Epoch="1" Major="12" Minor="57" Full="1.12.57" />
  <gnm:Attributes>
    <gnm:Attribute>
      <gnm:name>WorkbookView::show_horizontal_scrollbar</gnm:name>
      <gnm:value>TRUE</gnm:value>
    </gnm:Attribute>
    <gnm:Attribute>
      <gnm:name>WorkbookView::show_vertical_scrollbar</gnm:name>
      <gnm:value>TRUE</gnm:value>
    </gnm:Attribute>
  </gnm:Attributes>
  <gnm:Sheets>
${sheetBlocks}
  </gnm:Sheets>
</gnm:Workbook>
`;
}

export function exportGnumericBytes(workbook: WorkbookData, compressed = true): Uint8Array {
  const xml = serializeGnumericXml(workbook);
  const rawBytes = strToU8(xml);
  return compressed ? gzipSync(rawBytes, { level: 6 }) : rawBytes;
}

export function parseGnumericBytes(bytes: Uint8Array, fileName: string): WorkbookData {
  // Check gzip magic header 0x1f 0x8b
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const xmlStr = strFromU8(isGzip ? gunzipSync(bytes) : bytes);
  const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');

  const sheetNodes = Array.from(doc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'Sheet'
  );

  const sheets: SheetData[] = sheetNodes.map((sheetEl, idx) => {
    const nameNode = Array.from(sheetEl.children).find((c) => c.localName === 'Name');
    const name = nameNode?.textContent?.trim() || `Sheet${idx + 1}`;
    const cells: Record<string, CellData> = {};
    const colWidths: Record<number, number> = {};
    const sharedExprs: Record<string, string> = {};

    // Read column widths
    const colInfoNodes = Array.from(sheetEl.getElementsByTagName('*')).filter(
      (el) => el.localName === 'ColInfo'
    );
    for (const colInfo of colInfoNodes) {
      const no = parseInt(colInfo.getAttribute('No') || '-1', 10);
      const unit = parseFloat(colInfo.getAttribute('Unit') || '0');
      if (no >= 0 && unit > 0) {
        colWidths[no] = Math.max(56, Math.round(unit / 0.75));
      }
    }

    // Read styles
    const styleRegions = Array.from(sheetEl.getElementsByTagName('*')).filter(
      (el) => el.localName === 'StyleRegion'
    );
    const cellStyles: Record<string, CellData['style']> = {};
    for (const region of styleRegions) {
      const startCol = parseInt(region.getAttribute('startCol') || '0', 10);
      const startRow = parseInt(region.getAttribute('startRow') || '0', 10);
      const endCol = parseInt(region.getAttribute('endCol') || String(startCol), 10);
      const endRow = parseInt(region.getAttribute('endRow') || String(startRow), 10);
      const styleEl = Array.from(region.children).find((c) => c.localName === 'Style');
      if (!styleEl) continue;

      const fmtAttr = styleEl.getAttribute('Format') || '';
      let numFormat: NonNullable<CellData['style']>['numFormat'] | undefined;
      if (fmtAttr.includes('$')) numFormat = 'currency';
      else if (fmtAttr.includes('%')) numFormat = 'percent';
      else if (fmtAttr.includes('.00')) numFormat = 'number';
      else if (fmtAttr === '#,##0') numFormat = 'integer';

      const fontEl = Array.from(styleEl.children).find((c) => c.localName === 'Font');
      const bold = fontEl?.getAttribute('Bold') === '1';
      const italic = fontEl?.getAttribute('Italic') === '1';

      if (bold || italic || numFormat) {
        // Guard against massive whole-sheet style regions blowing up sparse map
        const span = (endRow - startRow + 1) * (endCol - startCol + 1);
        if (span <= 2000) {
          for (let r = startRow; r <= endRow; r++) {
            for (let c = startCol; c <= endCol; c++) {
              cellStyles[coordKey(r, c)] = {
                ...(cellStyles[coordKey(r, c)] || {}),
                ...(bold ? { bold: true } : {}),
                ...(italic ? { italic: true } : {}),
                ...(numFormat ? { numFormat } : {}),
              };
            }
          }
        }
      }
    }

    // Read cells
    const cellNodes = Array.from(sheetEl.getElementsByTagName('*')).filter(
      (el) => el.localName === 'Cell'
    );
    let maxRow = 44;
    let maxCol = 15;

    for (const cellEl of cellNodes) {
      const row = parseInt(cellEl.getAttribute('Row') || '-1', 10);
      const col = parseInt(cellEl.getAttribute('Col') || '-1', 10);
      if (row < 0 || col < 0) continue;

      const exprId = cellEl.getAttribute('ExprID');
      let text = cellEl.textContent ?? '';
      if (exprId) {
        if (text.trim()) {
          sharedExprs[exprId] = text;
        } else if (sharedExprs[exprId]) {
          text = sharedExprs[exprId];
        }
      }

      const key = coordKey(row, col);
      cells[key] = {
        raw: text,
        value: null,
        style: cellStyles[key],
      };
      if (row + 10 > maxRow) maxRow = row + 10;
      if (col + 4 > maxCol) maxCol = col + 4;
    }

    // Read embedded cell images (<gnm:SheetObjectImage>)
    const imgNodes = Array.from(sheetEl.getElementsByTagName('*')).filter(
      (el) => el.localName === 'SheetObjectImage'
    );
    for (const imgEl of imgNodes) {
      const bound = imgEl.getAttribute('ObjectBound') || '';
      const firstRef = bound.split(':')[0]?.trim() || '';
      const coord = parseA1(firstRef);
      const contentEl = Array.from(imgEl.children).find((c) => c.localName === 'Content');
      const b64 = contentEl?.textContent?.replace(/\s+/g, '') || '';
      if (!coord || !b64) continue;
      const ext = (contentEl?.getAttribute('image-type') || 'png').toLowerCase();
      const mime = extToMime(ext);
      const key = coordKey(coord.row, coord.col);
      const existing = cells[key] ?? { raw: '', value: null, style: cellStyles[key] };
      cells[key] = {
        ...existing,
        image: {
          dataUrl: `data:${mime};base64,${b64}`,
          mime,
          ext,
          name: `image_${firstRef}.${ext}`,
        },
      };
      if (coord.row + 10 > maxRow) maxRow = coord.row + 10;
      if (coord.col + 4 > maxCol) maxCol = coord.col + 4;
    }

    return {
      id: `sheet-${idx + 1}`,
      name,
      rows: Math.min(Math.max(45, maxRow), 500),
      cols: Math.min(Math.max(16, maxCol), 52),
      cells,
      colWidths,
    };
  });

  if (sheets.length === 0) {
    sheets.push({ id: 'sheet-1', name: 'Sheet1', rows: 45, cols: 16, cells: {}, colWidths: {} });
  }

  return recalculateWorkbook({
    name: fileName,
    sourceFormat: isGzip ? 'gnumeric' : 'xml',
    activeSheetId: sheets[0].id,
    sheets,
  });
}

/* ============================================================================
 * 2. OOXML EXCEL (.xlsx)
 * ========================================================================== */

export function serializeXlsxSheetXml(
  sheet: SheetData,
  sharedStrings: string[],
  stringMap: Map<string, number>,
  hasDrawing = false
): string {
  const byRow = new Map<number, Array<{ col: number; cell: CellData }>>();
  for (const [key, cell] of Object.entries(sheet.cells)) {
    if (!cell.raw && cell.value === null) continue;
    const { row, col } = parseCoordKey(key);
    const list = byRow.get(row) ?? [];
    list.push({ col, cell });
    byRow.set(row, list);
  }

  const getSharedIdx = (s: string): number => {
    const existing = stringMap.get(s);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(s);
    stringMap.set(s, idx);
    return idx;
  };

  const rowsXml = Array.from(byRow.entries())
    .sort(([a], [b]) => a - b)
    .map(([rowIdx, entries]) => {
      entries.sort((a, b) => a.col - b.col);
      const cellsXml = entries
        .map(({ col, cell }) => {
          const ref = coordToA1(rowIdx, col);
          if (cell.raw.startsWith('=')) {
            const formulaBody = escapeXml(cell.raw.slice(1));
            const cached =
              typeof cell.value === 'number' && Number.isFinite(cell.value)
                ? `<v>${cell.value}</v>`
                : '';
            return `<c r="${ref}"><f>${formulaBody}</f>${cached}</c>`;
          }
          if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
            return `<c r="${ref}"><v>${cell.value}</v></c>`;
          }
          if (typeof cell.value === 'boolean') {
            return `<c r="${ref}" t="b"><v>${cell.value ? 1 : 0}</v></c>`;
          }
          const idx = getSharedIdx(cell.raw);
          return `<c r="${ref}" t="s"><v>${idx}</v></c>`;
        })
        .join('');
      return `    <row r="${rowIdx + 1}">${cellsXml}</row>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"${
    hasDrawing
      ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
      : ''
  }>
  <sheetData>
${rowsXml}
  </sheetData>${hasDrawing ? '\n  <drawing r:id="rIdDrw"/>' : ''}
</worksheet>
`;
}

export function exportXlsxBytes(workbook: WorkbookData): Uint8Array {
  const sharedStrings: string[] = [];
  const stringMap = new Map<string, number>();
  const files: Record<string, Uint8Array> = {};

  const sheetOverrides: string[] = [];
  const wbSheetsXml: string[] = [];
  const wbRelsXml: string[] = [];

  workbook.sheets.forEach((sheet, idx) => {
    const n = idx + 1;
    const imageEntries = Object.entries(sheet.cells)
      .filter(([, cell]) => Boolean(cell.image))
      .map(([key, cell]) => ({ ...parseCoordKey(key), image: cell.image! }));
    const hasDrawing = imageEntries.length > 0;

    const sheetXml = serializeXlsxSheetXml(sheet, sharedStrings, stringMap, hasDrawing);
    files[`xl/worksheets/sheet${n}.xml`] = strToU8(sheetXml);
    sheetOverrides.push(
      `  <Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    );
    wbSheetsXml.push(
      `    <sheet name="${escapeXml(sheet.name)}" sheetId="${n}" r:id="rId${n}"/>`
    );
    wbRelsXml.push(
      `  <Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`
    );

    if (hasDrawing) {
      sheetOverrides.push(
        `  <Override PartName="/xl/drawings/drawing${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`
      );
      const drwRels: string[] = [];
      const drwAnchors: string[] = [];
      imageEntries.forEach((entry, imgIdx) => {
        const m = imgIdx + 1;
        const ext = entry.image.ext || 'png';
        const mediaPath = `xl/media/s${n}_img${m}.${ext}`;
        files[mediaPath] = dataUrlToBytes(entry.image.dataUrl);
        drwRels.push(
          `  <Relationship Id="rId${m}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/s${n}_img${m}.${ext}"/>`
        );
        drwAnchors.push(
          `  <xdr:twoCellAnchor><xdr:from><xdr:col>${entry.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${entry.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${entry.col + 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${entry.row + 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${m}" name="${escapeXml(entry.image.name)}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${m}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>`
        );
      });

      files[`xl/drawings/drawing${n}.xml`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">\n${drwAnchors.join('\n')}\n</xdr:wsDr>`
      );
      files[`xl/drawings/_rels/drawing${n}.xml.rels`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n${drwRels.join('\n')}\n</Relationships>`
      );
      files[`xl/worksheets/_rels/sheet${n}.xml.rels`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n  <Relationship Id="rIdDrw" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${n}.xml"/>\n</Relationships>`
      );
    }
  });

  const ssRelId = workbook.sheets.length + 1;
  wbRelsXml.push(
    `  <Relationship Id="rId${ssRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`
  );

  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="bmp" ContentType="image/bmp"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
${sheetOverrides.join('\n')}
</Types>`);

  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);

  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
${wbSheetsXml.join('\n')}
  </sheets>
</workbook>`);

  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${wbRelsXml.join('\n')}
</Relationships>`);

  const ssItems = sharedStrings.map((s) => `  <si><t>${escapeXml(s)}</t></si>`).join('\n');
  files['xl/sharedStrings.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
${ssItems}
</sst>`);

  return zipSync(files, { level: 6 });
}

export function parseXlsxBytes(bytes: Uint8Array, fileName: string): WorkbookData {
  const archive = unzipSync(bytes);
  const parser = new DOMParser();

  // Shared strings
  const sharedStrings: string[] = [];
  if (archive['xl/sharedStrings.xml']) {
    const ssDoc = parser.parseFromString(strFromU8(archive['xl/sharedStrings.xml']), 'application/xml');
    const siNodes = Array.from(ssDoc.getElementsByTagName('*')).filter((el) => el.localName === 'si');
    for (const si of siNodes) {
      const tNodes = Array.from(si.getElementsByTagName('*')).filter((el) => el.localName === 't');
      sharedStrings.push(tNodes.map((t) => t.textContent || '').join(''));
    }
  }

  // Workbook relationships
  const relMap = new Map<string, string>();
  if (archive['xl/_rels/workbook.xml.rels']) {
    const relDoc = parser.parseFromString(
      strFromU8(archive['xl/_rels/workbook.xml.rels']),
      'application/xml'
    );
    const rels = Array.from(relDoc.getElementsByTagName('*')).filter(
      (el) => el.localName === 'Relationship'
    );
    for (const rel of rels) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target) {
        const clean = target.startsWith('/') ? target.slice(1) : target.startsWith('xl/') ? target : `xl/${target}`;
        relMap.set(id, clean);
      }
    }
  }

  const sheetSpecs: Array<{ name: string; path: string }> = [];
  if (archive['xl/workbook.xml']) {
    const wbDoc = parser.parseFromString(strFromU8(archive['xl/workbook.xml']), 'application/xml');
    const sheetEls = Array.from(wbDoc.getElementsByTagName('*')).filter(
      (el) => el.localName === 'sheet'
    );
    sheetEls.forEach((el, idx) => {
      const name = el.getAttribute('name') || `Sheet${idx + 1}`;
      const rId = el.getAttribute('r:id') || el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || '';
      const path = relMap.get(rId) || `xl/worksheets/sheet${idx + 1}.xml`;
      sheetSpecs.push({ name, path });
    });
  }

  if (sheetSpecs.length === 0) {
    Object.keys(archive)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()
      .forEach((path, idx) => sheetSpecs.push({ name: `Sheet${idx + 1}`, path }));
  }

  const sheets: SheetData[] = sheetSpecs.map((spec, idx) => {
    const cells: Record<string, CellData> = {};
    let maxRow = 44;
    let maxCol = 15;
    const rawXmlBytes = archive[spec.path];

    if (rawXmlBytes) {
      const wsDoc = parser.parseFromString(strFromU8(rawXmlBytes), 'application/xml');
      const cNodes = Array.from(wsDoc.getElementsByTagName('*')).filter((el) => el.localName === 'c');
      for (const cEl of cNodes) {
        const ref = cEl.getAttribute('r');
        if (!ref) continue;
        const coord = parseA1(ref);
        if (!coord) continue;

        const type = cEl.getAttribute('t') || '';
        const fNode = Array.from(cEl.children).find((ch) => ch.localName === 'f');
        const vNode = Array.from(cEl.children).find((ch) => ch.localName === 'v');
        const isNode = Array.from(cEl.children).find((ch) => ch.localName === 'is');

        let raw = '';
        if (fNode && fNode.textContent) {
          raw = fNode.textContent.startsWith('=') ? fNode.textContent : `=${fNode.textContent}`;
        } else if (type === 's' && vNode?.textContent) {
          const idxStr = parseInt(vNode.textContent, 10);
          raw = sharedStrings[idxStr] ?? '';
        } else if (type === 'b' && vNode?.textContent) {
          raw = vNode.textContent === '1' ? 'TRUE' : 'FALSE';
        } else if (type === 'inlineStr' && isNode) {
          raw = isNode.textContent ?? '';
        } else if (vNode?.textContent) {
          raw = vNode.textContent;
        }

        if (raw !== '') {
          cells[coordKey(coord.row, coord.col)] = { raw, value: null };
          if (coord.row + 10 > maxRow) maxRow = coord.row + 10;
          if (coord.col + 4 > maxCol) maxCol = coord.col + 4;
        }
      }
    }

    return {
      id: `sheet-${idx + 1}`,
      name: spec.name,
      rows: Math.min(Math.max(45, maxRow), 500),
      cols: Math.min(Math.max(16, maxCol), 52),
      cells,
      colWidths: {},
    };
  });

  if (sheets.length === 0) {
    sheets.push({ id: 'sheet-1', name: 'Sheet1', rows: 45, cols: 16, cells: {}, colWidths: {} });
  }

  return recalculateWorkbook({
    name: fileName,
    sourceFormat: 'xlsx',
    activeSheetId: sheets[0].id,
    sheets,
  });
}

/* ============================================================================
 * 3. OPENDOCUMENT SPREADSHEET (.ods)
 * ========================================================================== */

export function serializeOdsContentXml(workbook: WorkbookData): string {
  const tablesXml = workbook.sheets
    .map((sheet, sheetIdx) => {
      const { maxRow, maxCol } = getBounds(sheet);
      const rows: string[] = [];
      for (let r = 0; r <= maxRow; r++) {
        const cols: string[] = [];
        for (let c = 0; c <= maxCol; c++) {
          const cell = sheet.cells[coordKey(r, c)];
          if (!cell || (!cell.raw && cell.value === null && !cell.image)) {
            cols.push('          <table:table-cell/>');
            continue;
          }
          const imgFrame = cell.image
            ? `<draw:frame svg:width="2.2cm" svg:height="1.2cm"><draw:image xlink:href="Pictures/s${sheetIdx + 1}_${r}_${c}.${escapeXml(
                cell.image.ext
              )}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>`
            : '';
          const formulaAttr = cell.raw.startsWith('=')
            ? ` table:formula="of:${escapeXml(cell.raw)}"`
            : '';
          if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
            cols.push(
              `          <table:table-cell office:value-type="float" office:value="${cell.value}"${formulaAttr}>${imgFrame}<text:p>${escapeXml(
                formatCellValue(cell)
              )}</text:p></table:table-cell>`
            );
          } else if (typeof cell.value === 'boolean') {
            cols.push(
              `          <table:table-cell office:value-type="boolean" office:boolean-value="${
                cell.value ? 'true' : 'false'
              }"${formulaAttr}>${imgFrame}<text:p>${cell.value ? 'TRUE' : 'FALSE'}</text:p></table:table-cell>`
            );
          } else if (cell.raw || cell.value !== null) {
            cols.push(
              `          <table:table-cell office:value-type="string"${formulaAttr}>${imgFrame}<text:p>${escapeXml(
                formatCellValue(cell)
              )}</text:p></table:table-cell>`
            );
          } else {
            cols.push(`          <table:table-cell>${imgFrame}</table:table-cell>`);
          }
        }
        rows.push(`        <table:table-row>\n${cols.join('\n')}\n        </table:table-row>`);
      }

      return `      <table:table table:name="${escapeXml(sheet.name)}">\n${rows.join('\n')}\n      </table:table>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:xlink="http://www.w3.org/1999/xlink"
  xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2"
  office:version="1.2">
  <office:body>
    <office:spreadsheet>
${tablesXml}
    </office:spreadsheet>
  </office:body>
</office:document-content>
`;
}

export function exportOdsBytes(workbook: WorkbookData): Uint8Array {
  const mime = strToU8('application/vnd.oasis.opendocument.spreadsheet');
  const content = strToU8(serializeOdsContentXml(workbook));

  const zipEntries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    mimetype: [mime, { level: 0 }],
    'content.xml': [content, { level: 6 }],
  };
  const extraManifest: string[] = [];

  workbook.sheets.forEach((sheet, sheetIdx) => {
    for (const [key, cell] of Object.entries(sheet.cells)) {
      if (!cell.image) continue;
      const { row, col } = parseCoordKey(key);
      const path = `Pictures/s${sheetIdx + 1}_${row}_${col}.${cell.image.ext}`;
      zipEntries[path] = [dataUrlToBytes(cell.image.dataUrl), { level: 0 }];
      extraManifest.push(
        `  <manifest:file-entry manifest:full-path="${escapeXml(path)}" manifest:media-type="${escapeXml(cell.image.mime)}"/>`
      );
    }
  });

  const manifest = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>${
    extraManifest.length > 0 ? `\n${extraManifest.join('\n')}` : ''
  }
</manifest:manifest>`);
  zipEntries['META-INF/manifest.xml'] = [manifest, { level: 6 }];

  return zipSync(zipEntries);
}

function normalizeOdsFormula(rawFormula: string): string {
  // Strip OpenFormula namespace prefix "of:=" or "oooc:=" and convert [.A1:.B4] -> A1:B4
  let f = rawFormula.replace(/^[a-zA-Z0-9_-]+:/, '');
  f = f.replace(/\[\.([A-Za-z0-9$]+):\.([A-Za-z0-9$]+)\]/g, '$1:$2');
  f = f.replace(/\[\.([A-Za-z0-9$]+)\]/g, '$1');
  f = f.replace(/\[([^\]]+)!\.([A-Za-z0-9$]+)\]/g, '$1!$2');
  return f.startsWith('=') ? f : `=${f}`;
}

export function parseOdsBytes(bytes: Uint8Array, fileName: string): WorkbookData {
  const archive = unzipSync(bytes);
  const contentBytes = archive['content.xml'];
  if (!contentBytes) {
    throw new Error('Invalid ODS archive: missing content.xml');
  }

  const doc = new DOMParser().parseFromString(strFromU8(contentBytes), 'application/xml');
  const tableNodes = Array.from(doc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'table'
  );

  const sheets: SheetData[] = tableNodes.map((tableEl, idx) => {
    const name = tableEl.getAttribute('table:name') || `Sheet${idx + 1}`;
    const cells: Record<string, CellData> = {};
    let rowIdx = 0;
    let maxCol = 15;

    const rowNodes = Array.from(tableEl.children).filter((el) => el.localName === 'table-row');
    for (const rowEl of rowNodes) {
      const rowRepeat = Math.min(
        parseInt(rowEl.getAttribute('table:number-rows-repeated') || '1', 10),
        200
      );
      const cellNodes = Array.from(rowEl.children).filter(
        (el) => el.localName === 'table-cell' || el.localName === 'covered-table-cell'
      );

      let colIdx = 0;
      const rowEntries: Array<{ col: number; raw: string; image?: CellImage }> = [];

      for (const cellEl of cellNodes) {
        const colRepeat = parseInt(cellEl.getAttribute('table:number-columns-repeated') || '1', 10);
        const formula = cellEl.getAttribute('table:formula');
        const valType = cellEl.getAttribute('office:value-type');
        const officeVal = cellEl.getAttribute('office:value');
        const boolVal = cellEl.getAttribute('office:boolean-value');
        const pNodes = Array.from(cellEl.children).filter((c) => c.localName === 'p');
        const text = pNodes.map((p) => p.textContent || '').join('\n');

        let cellImage: CellImage | undefined;
        const drawImg = Array.from(cellEl.getElementsByTagName('*')).find(
          (el) => el.localName === 'image'
        );
        if (drawImg) {
          const href =
            drawImg.getAttribute('xlink:href') ||
            drawImg.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
            '';
          const cleanHref = href.replace(/^\.\//, '');
          const imgBytes = archive[cleanHref];
          if (imgBytes) {
            const ext = cleanHref.split('.').pop()?.toLowerCase() || 'png';
            const mime = extToMime(ext);
            cellImage = {
              dataUrl: bytesToDataUrl(imgBytes, mime),
              mime,
              ext,
              name: cleanHref.split('/').pop() || `image.${ext}`,
            };
          }
        }

        let raw = '';
        if (formula) {
          raw = normalizeOdsFormula(formula);
        } else if ((valType === 'float' || valType === 'currency' || valType === 'percentage') && officeVal !== null) {
          raw = officeVal;
        } else if (valType === 'boolean' && boolVal !== null) {
          raw = boolVal.toUpperCase();
        } else if (text) {
          raw = text;
        }

        if (raw !== '' || cellImage) {
          const safeRepeat = Math.min(colRepeat, 50);
          for (let k = 0; k < safeRepeat; k++) {
            rowEntries.push({ col: colIdx + k, raw, image: k === 0 ? cellImage : undefined });
            if (colIdx + k + 4 > maxCol) maxCol = colIdx + k + 4;
          }
        }
        colIdx += colRepeat;
      }

      if (rowEntries.length > 0) {
        for (let rr = 0; rr < rowRepeat; rr++) {
          for (const entry of rowEntries) {
            cells[coordKey(rowIdx + rr, entry.col)] = {
              raw: entry.raw,
              value: null,
              ...(rr === 0 && entry.image ? { image: entry.image } : {}),
            };
          }
        }
      }
      rowIdx += rowRepeat;
      if (rowIdx > 500) break;
    }

    return {
      id: `sheet-${idx + 1}`,
      name,
      rows: Math.min(Math.max(45, rowIdx + 10), 500),
      cols: Math.min(Math.max(16, maxCol), 52),
      cells,
      colWidths: {},
    };
  });

  if (sheets.length === 0) {
    sheets.push({ id: 'sheet-1', name: 'Sheet1', rows: 45, cols: 16, cells: {}, colWidths: {} });
  }

  return recalculateWorkbook({
    name: fileName,
    sourceFormat: 'ods',
    activeSheetId: sheets[0].id,
    sheets,
  });
}

/* ============================================================================
 * 4. CSV & TSV (RFC 4180)
 * ========================================================================== */

export function serializeDelimited(sheet: SheetData, delimiter: ',' | '\t'): string {
  const { maxRow, maxCol } = getBounds(sheet);
  const lines: string[] = [];

  for (let r = 0; r <= maxRow; r++) {
    const fields: string[] = [];
    for (let c = 0; c <= maxCol; c++) {
      const cell = sheet.cells[coordKey(r, c)];
      const text = cell ? formatCellValue(cell) : '';
      if (
        text.includes(delimiter) ||
        text.includes('"') ||
        text.includes('\n') ||
        text.includes('\r')
      ) {
        fields.push(`"${text.replace(/"/g, '""')}"`);
      } else {
        fields.push(text);
      }
    }
    lines.push(fields.join(delimiter));
  }
  return lines.join('\n') + '\n';
}

export function parseDelimitedText(
  text: string,
  delimiter: ',' | '\t',
  fileName: string
): WorkbookData {
  const cells: Record<string, CellData> = {};
  let row = 0;
  let col = 0;
  let field = '';
  let inQuotes = false;
  let maxCol = 15;

  const commitField = () => {
    if (field !== '') {
      cells[coordKey(row, col)] = { raw: field, value: null };
      if (col + 4 > maxCol) maxCol = col + 4;
    }
    field = '';
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        commitField();
        col++;
      } else if (ch === '\r' && text[i + 1] === '\n') {
        commitField();
        row++;
        col = 0;
        i++;
      } else if (ch === '\n' || ch === '\r') {
        commitField();
        row++;
        col = 0;
      } else {
        field += ch;
      }
    }
  }
  commitField();

  const sheet: SheetData = {
    id: 'sheet-1',
    name: fileName.replace(/\.(csv|tsv)$/i, '') || 'Sheet1',
    rows: Math.min(Math.max(45, row + 15), 500),
    cols: Math.min(Math.max(16, maxCol), 52),
    cells,
    colWidths: {},
  };

  return recalculateWorkbook({
    name: fileName,
    sourceFormat: delimiter === '\t' ? 'tsv' : 'csv',
    activeSheetId: sheet.id,
    sheets: [sheet],
  });
}

/* ============================================================================
 * 5. UNIFIED IMPORT / EXPORT DISPATCHER
 * ========================================================================== */

export async function importSpreadsheetFile(file: File): Promise<WorkbookData> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (ext === 'gnumeric' || ext === 'xml') {
    return parseGnumericBytes(bytes, file.name);
  }
  if (ext === 'xlsx') {
    return parseXlsxBytes(bytes, file.name);
  }
  if (ext === 'ods') {
    return parseOdsBytes(bytes, file.name);
  }
  if (ext === 'tsv') {
    return parseDelimitedText(strFromU8(bytes), '\t', file.name);
  }
  if (ext === 'csv' || ext === 'txt') {
    return parseDelimitedText(strFromU8(bytes), ',', file.name);
  }

  // Sniff magic bytes: gzip -> gnumeric; PK -> xlsx or ods
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return parseGnumericBytes(bytes, file.name);
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const archive = unzipSync(bytes);
    if (archive['content.xml']) return parseOdsBytes(bytes, file.name);
    return parseXlsxBytes(bytes, file.name);
  }

  return parseDelimitedText(strFromU8(bytes), ',', file.name);
}

export function exportWorkbookAsDownload(workbook: WorkbookData, format: SpreadsheetFormat): void {
  const baseName = workbook.name.replace(/\.(gnumeric|xlsx|ods|csv|tsv|xml)$/i, '') || 'workbook';
  const activeSheet =
    workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0];

  let blob: Blob;
  let ext: string;

  switch (format) {
    case 'gnumeric': {
      const bytes = exportGnumericBytes(workbook, true);
      blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/x-gnumeric' });
      ext = 'gnumeric';
      break;
    }
    case 'xml': {
      const bytes = exportGnumericBytes(workbook, false);
      blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/xml' });
      ext = 'xml';
      break;
    }
    case 'xlsx': {
      const bytes = exportXlsxBytes(workbook);
      blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      ext = 'xlsx';
      break;
    }
    case 'ods': {
      const bytes = exportOdsBytes(workbook);
      blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: 'application/vnd.oasis.opendocument.spreadsheet',
      });
      ext = 'ods';
      break;
    }
    case 'tsv': {
      const text = serializeDelimited(activeSheet, '\t');
      blob = new Blob([text], { type: 'text/tab-separated-values;charset=utf-8' });
      ext = 'tsv';
      break;
    }
    case 'csv':
    default: {
      const text = serializeDelimited(activeSheet, ',');
      blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      ext = 'csv';
      break;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportAllCompatibleFormatsZip(workbook: WorkbookData): void {
  const baseName = workbook.name.replace(/\.(gnumeric|xlsx|ods|csv|tsv|xml)$/i, '') || 'workbook';
  const activeSheet =
    workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0];

  const bundle: Record<string, Uint8Array> = {
    [`${baseName}.gnumeric`]: exportGnumericBytes(workbook, true),
    [`${baseName}.xml`]: exportGnumericBytes(workbook, false),
    [`${baseName}.xlsx`]: exportXlsxBytes(workbook),
    [`${baseName}.ods`]: exportOdsBytes(workbook),
    [`${baseName}.csv`]: strToU8(serializeDelimited(activeSheet, ',')),
    [`${baseName}.tsv`]: strToU8(serializeDelimited(activeSheet, '\t')),
  };

  const zipped = zipSync(bundle, { level: 6 });
  const blob = new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}-all-formats.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function getInspectableFormatText(workbook: WorkbookData, format: SpreadsheetFormat): string {
  const activeSheet =
    workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0];

  switch (format) {
    case 'gnumeric':
    case 'xml':
      return serializeGnumericXml(workbook);
    case 'xlsx': {
      const ss: string[] = [];
      const map = new Map<string, number>();
      const sheetXml = serializeXlsxSheetXml(activeSheet, ss, map);
      const ssPreview = ss
        .map((s, i) => `  <!-- [${i}] --> <si><t>${escapeXml(s)}</t></si>`)
        .join('\n');
      return `<!-- xl/worksheets/sheet1.xml (${activeSheet.name}) -->\n${sheetXml}\n<!-- xl/sharedStrings.xml (${ss.length} entries) -->\n<sst count="${ss.length}">\n${ssPreview}\n</sst>`;
    }
    case 'ods':
      return serializeOdsContentXml(workbook);
    case 'tsv':
      return serializeDelimited(activeSheet, '\t');
    case 'csv':
    default:
      return serializeDelimited(activeSheet, ',');
  }
}

export function formatSelectionLabel(
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number
): string {
  const a = `${colIndexToLabel(startCol)}${startRow + 1}`;
  if (startRow === endRow && startCol === endCol) return a;
  const b = `${colIndexToLabel(endCol)}${endRow + 1}`;
  return `${a}:${b}`;
}
