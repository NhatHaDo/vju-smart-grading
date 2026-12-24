/**
 * TemplateBuilderPage.tsx — tạo mẫu phiếu cho thầy cô (2026-12-23).
 *
 * "t cần giao diện dễ dùng, dễ hiểu": 3 bước trên một màn hình — tải ảnh phiếu,
 * đánh dấu từng vùng bằng 2 lần bấm (tâm ô đầu, tâm ô cuối), lưu rồi chấm thử.
 * Lưới ô được tính từ 2 điểm đó và gửi đi đúng định dạng của màn đo toạ độ cũ
 * (TemplateCoordinatePage, vẫn dùng để sửa mẫu đã lưu và cho phiếu đặc biệt).
 */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import PageHeader from '../components/layout/PageHeader';
import { useAuth } from '../app/providers';
import { customFormsApi, requestRaw } from '../services/apiClient';
import { fieldToPayload, type FieldDef, type FieldMeasurement } from './TemplateCoordinatePage';

const PAGE: [number, number] = [1000, 1414];

type Info = 'sbd' | 'made' | 'cccd' | 'cathi' | 'mactdt' | 'tuchon';
type Kind = 'mcq' | 'tf' | 'num' | Info;
type Pt = { x: number; y: number };
/** `num` = a numeric short answer: rows/cols/first/last are the 0–9 grid; `sign`
 *  and `commas` are the "−" and "," bubbles above it (commas: column indexes). */
interface Region { id: number; kind: Kind; rows: number; cols: number; first: Pt; last: Pt; sign?: boolean; commas?: number[] }

// Block names the grader already knows for the student-information grids
const INFO_KEYS: Record<Info, string> = { sbd: 'SoBaoDanh', made: 'MaDe', cccd: 'CCCD', cathi: 'CaThi', mactdt: 'MaCTDT', tuchon: 'TuChon' };
const isInfo = (k: Kind): k is Info => k in INFO_KEYS;

const digits = (name: string) => ({ name, hint: 'Khung tô số, mỗi cột là một chữ số', first: 'ô tròn trên cùng của cột đầu', last: 'ô tròn dưới cùng của cột cuối' });
const KINDS: Record<Kind, { name: string; hint: string; first: string; last: string }> = {
  mcq:    { name: 'Câu trắc nghiệm (A B C D)', hint: 'Bấm một lần được cả dãy khung nằm ngang', first: 'ô đầu tiên (góc trên bên trái)', last: 'ô cuối cùng (góc dưới bên phải)' },
  tf:     { name: 'Câu Đúng / Sai', hint: 'Bấm một lần được cả dãy câu nằm ngang', first: 'ô Đúng ý a của câu đầu', last: 'ô Sai ý d của câu cuối' },
  num:    { name: 'Câu trả lời bằng số', hint: 'Bấm một lần được cả dãy câu; máy tự tìm ô dấu − và dấu phẩy', first: 'ô số 0 ở cột đầu của câu đầu', last: 'ô số 9 ở cột cuối của câu cuối' },
  sbd:    digits('Số báo danh'),
  made:   digits('Mã đề'),
  cccd:   digits('Số căn cước công dân'),
  cathi:  digits('Ca thi'),
  mactdt: digits('Mã chương trình đào tạo'),
  tuchon: digits('Mã môn tự chọn'),
};

function shape(kind: Kind, count: number, options: number): { rows: number; cols: number } {
  if (kind === 'mcq') return { rows: count, cols: options };
  if (kind === 'tf') return { rows: 4, cols: 2 };
  if (kind === 'num') return { rows: 10, cols: 4 };
  return { rows: 10, cols: count };
}

/** Grid spacing from the centres of the first and last bubble. */
function grid(r: Pick<Region, 'rows' | 'cols' | 'first' | 'last'>) {
  const gx = r.cols > 1 ? (r.last.x - r.first.x) / (r.cols - 1) : null;
  const gy = r.rows > 1 ? (r.last.y - r.first.y) / (r.rows - 1) : null;
  const hgap = gx ?? gy ?? 0;
  const vgap = gy ?? gx ?? 0;
  const size = Math.min(30, Math.max(8, Math.round(Math.min(hgap, vgap) * 0.6)));
  return { hgap, vgap, size };
}

/** True when two marked regions share part of the sheet. */
function overlaps(a: Pick<Region, 'rows' | 'cols' | 'first' | 'last'>, b: Pick<Region, 'rows' | 'cols' | 'first' | 'last'>) {
  const pad = grid(a).size / 2 + grid(b).size / 2 - 2;
  return a.first.x < b.last.x + pad && b.first.x < a.last.x + pad
      && a.first.y < b.last.y + pad && b.first.y < a.last.y + pad;
}

/** Numbers the questions in the order the regions were added. */
function withNumbers(regions: Region[]) {
  let mcq = 1, tf = 1, num = 1;
  return regions.map(r => {
    if (r.kind === 'mcq') { const start = mcq; mcq += r.rows; return { r, start, title: `Trắc nghiệm, câu ${start}–${start + r.rows - 1}` }; }
    if (r.kind === 'tf')  { const n = tf; tf += 1; return { r, start: (n - 1) * 4 + 1, title: `Đúng/Sai, câu ${n}` }; }
    if (r.kind === 'num') { const n = num; num += 1; return { r, start: n, title: `Trả lời số, câu ${n}` }; }
    return { r, start: 1, title: `${KINDS[r.kind].name}, ${r.cols} cột` };
  });
}

function toAreas(regions: Region[], zeroLast: boolean) {
  return withNumbers(regions).flatMap(({ r, start, title }) => {
    const { hgap, vgap, size } = grid(r);
    const info = isInfo(r.kind);
    const def: FieldDef = {
      key: isInfo(r.kind) ? INFO_KEYS[r.kind] : `${r.kind}_${r.id}`,
      label: title, shortLabel: info ? KINDS[r.kind].name : title, group: info ? 'info' : 'mcq',
      fieldType: info ? 'QTYPE_INT' : r.kind === 'tf' ? 'QTYPE_TRUE_FALSE' : r.kind === 'num' ? 'QTYPE_SIGNED_DECIMAL' : 'QTYPE_MCQ4',
      hasSign: r.sign, decimalPositions: r.commas,
      rows: r.rows, cols: r.cols, color: '#C8102E',
      labelPrefix: r.kind === 'mcq' ? 'q' : r.kind, labelStart: start, includeInAnswerKey: !info,
    };
    const above = (r.sign ? 1 : 0) + (r.commas?.length ? 1 : 0);
    const top = r.first.y - above * vgap;
    const fm: FieldMeasurement = {
      box: [
        Math.max(0, Math.round(r.first.x - hgap / 2)), Math.max(0, Math.round(top - vgap / 2)),
        Math.min(PAGE[0], Math.round(r.last.x + hgap / 2)), Math.min(PAGE[1], Math.round(r.last.y + vgap / 2)),
      ],
      origin: [Math.round(r.first.x - size / 2), Math.round(top - size / 2)],
      bubbleDimensions: [size, size], hgap, vgap, rows: r.rows + above, cols: r.cols,
    };
    const areas = fieldToPayload(def, fm, PAGE);
    // same grid, digits printed 1…9 then 0 (the VJU sheets)
    return info && zeroLast ? areas.map(a => ({ ...a, fieldType: 'QTYPE_INT_FROM_1' })) : areas;
  });
}

/** The regions of a template saved by this page; null for any other template
 *  (those open in the manual coordinate screen). */
function fromAreas(areas: Record<string, unknown>[]): { regions: Region[]; zeroLast: boolean } | null {
  const regions: Region[] = [];
  let zeroLast = false;
  for (const [i, a] of areas.entries()) {
    const group = String(a.compositeGroup ?? '');
    if (group) {
      if (!/^num_\d+$/.test(group)) return null;
      if (a.compositeRole !== 'digits') continue;
      const origin = a.origin as number[], size = a.bubbleDimensions as number[];
      const cols = Number(a.physicalCols), hgap = Number(a.labelsGap), vgap = Number(a.bubblesGap);
      const part = (role: string) => areas.find(x => x.compositeGroup === group && x.compositeRole === role);
      const first = { x: origin[0] + size[0] / 2, y: origin[1] + size[1] / 2 };
      regions.push({ id: i + 1, kind: 'num', rows: 10, cols, first, last: { x: first.x + (cols - 1) * hgap, y: first.y + 9 * vgap },
        sign: !!part('sign'), commas: String(part('decimal')?.bubbleValues ?? '').split(',').filter(Boolean).map(Number) });
      continue;
    }
    const key = String(a.blockName ?? '');
    const info = (Object.keys(INFO_KEYS) as Info[]).find(k => INFO_KEYS[k] === key);
    const kind: Kind | undefined = info ?? (/^mcq_\d+$/.test(key) ? 'mcq' : /^tf_\d+$/.test(key) ? 'tf' : undefined);
    const origin = a.origin as number[] | undefined, size = a.bubbleDimensions as number[] | undefined;
    const rows = Number(a.physicalRows), cols = Number(a.physicalCols);
    if (!kind || !origin || !size || !rows || !cols) return null;
    if (a.fieldType === 'QTYPE_INT_FROM_1') zeroLast = true;
    const hgap = Number(info ? a.labelsGap : a.bubblesGap), vgap = Number(info ? a.bubblesGap : a.labelsGap);
    const first = { x: origin[0] + size[0] / 2, y: origin[1] + size[1] / 2 };
    regions.push({ id: i + 1, kind, rows, cols, first, last: { x: first.x + (cols - 1) * hgap, y: first.y + (rows - 1) * vgap } });
  }
  return regions.length ? { regions, zeroLast } : null;
}

const SNAP = 14;   // page units: less than half the gap between two bubbles

/** The centre of the bubble under the pointer, or the pointer itself. */
function snap(p: Pt, bubbles: number[][]): Pt & { snapped: boolean } {
  let best: number[] | undefined, dist = SNAP;
  for (const b of bubbles) {
    const d = Math.hypot(b[0] - p.x, b[1] - p.y);
    if (d < dist) { best = b; dist = d; }
  }
  return best ? { x: best[0], y: best[1], snapped: true } : { ...p, snapped: false };
}

function pointer(e: React.MouseEvent<SVGSVGElement>): Pt {
  const box = e.currentTarget.getBoundingClientRect();
  return { x: (e.clientX - box.left) / box.width * PAGE[0], y: (e.clientY - box.top) / box.height * PAGE[1] };
}

/** Magnifying glass beside the pointer: 70 page units shown 210 wide. */
function Loupe({ image, at }: { image: string; at: Pt & { snapped: boolean } }) {
  const size = 210, gap = 30;
  const x = at.x + gap + size > PAGE[0] ? at.x - gap - size : at.x + gap;
  const y = at.y - gap - size < 0 ? at.y + gap : at.y - gap - size;
  const color = at.snapped ? '#1D4ED8' : '#6B7280';
  return (
    <g pointerEvents="none">
      <svg x={x} y={y} width={size} height={size} viewBox={`${at.x - 35} ${at.y - 35} 70 70`}>
        <rect x={at.x - 35} y={at.y - 35} width={70} height={70} fill="#fff" />
        <image href={image} width={PAGE[0]} height={PAGE[1]} preserveAspectRatio="none" />
        <path d={`M${at.x - 9} ${at.y}h18M${at.x} ${at.y - 9}v18`} stroke={color} strokeWidth={0.8} />
        {at.snapped && <circle cx={at.x} cy={at.y} r={11} fill="none" stroke={color} strokeWidth={1} />}
      </svg>
      <rect x={x} y={y} width={size} height={size} fill="none" stroke={color} strokeWidth={3} />
    </g>
  );
}

type Block = { rows: number; cols: number; first: Pt; last: Pt; sign?: boolean; commas?: number[] };

/** The "−" bubble (first column only) and "," bubbles in the rows above a digit grid. */
function aboveGrid(xs: number[], ys: number[], bubbles: number[][]) {
  const gap = (ys[ys.length - 1] - ys[0]) / (ys.length - 1);
  const rows = new Map<number, number[]>();   // rows above the grid -> columns with a bubble
  for (const [x, y] of bubbles) {
    const up = (ys[0] - y) / gap, col = xs.findIndex(v => Math.abs(v - x) <= 7);
    if (col >= 0 && up > 0.6 && up < 2.6) rows.set(Math.round(up), [...(rows.get(Math.round(up)) ?? []), col]);
  }
  const lines = [...rows.values()];
  const comma = lines.find(cols => cols.some(c => c > 0));
  const commas = comma ? [...new Set(comma)].filter(c => c > 0).sort((a, b) => a - b) : [];
  return {
    sign: lines.some(cols => cols !== comma && cols.includes(0)),
    // the grader needs one unbroken run of comma positions
    commas: commas.length ? Array.from({ length: commas[commas.length - 1] - commas[0] + 1 }, (_, i) => commas[0] + i) : [],
  };
}

/** The question/digit blocks between two clicked corners, counted from the
 *  bubbles found on the photo. One pair of clicks may cover a whole row of
 *  answer boxes. A string is the reason it can't be used. */
function countGrid(kind: Kind, a: Pt, b: Pt, bubbles: number[][]): Block[] | string {
  const inside = bubbles.filter(([x, y]) => x >= Math.min(a.x, b.x) - 7 && x <= Math.max(a.x, b.x) + 7
    && y >= Math.min(a.y, b.y) - 7 && y <= Math.max(a.y, b.y) + 7);
  // positions shared by many bubbles: the columns (axis 0) or rows (axis 1)
  const lines = (axis: 0 | 1) => {
    const groups: number[][] = [];
    inside.map(p => p[axis]).sort((m, n) => m - n).forEach(v => {
      const g = groups[groups.length - 1];
      if (g && v - g[g.length - 1] <= 8) g.push(v); else groups.push([v]);
    });
    const most = Math.max(0, ...groups.map(g => g.length));
    return groups.filter(g => g.length >= most * 0.4).map(g => g.reduce((m, n) => m + n, 0) / g.length);
  };
  const xs = lines(0), ys = lines(1);
  const cols = xs.length, rows = ys.length;
  const gapsOf = (v: number[]) => v.slice(1).map((n, i) => n - v[i]);
  const differ = (gaps: number[]) => {
    const mid = [...gaps].sort((m, n) => m - n)[Math.floor(gaps.length / 2)];
    return gaps.some(g => g < mid * 0.7 || g > mid * 1.3);
  };
  const retry = 'Bấm lại, hoặc chọn "Tự nhập số câu / số cột".';
  const tooMuch = `Hai điểm đang gộp những khung không giống nhau. ${retry}`;
  if (!rows || !cols || inside.length < rows * cols * 0.75) return `Máy không đếm được các ô trong khung này. ${retry}`;
  if (differ(gapsOf(ys))) return tooMuch;

  // columns of each block, left to right
  let parts: number[][] = [xs];
  if (kind === 'tf') {
    if (rows !== 4 || cols % 2) return `Câu Đúng/Sai cần 4 hàng và 2 cột mỗi câu, máy đếm được ${rows} hàng, ${cols} cột. ${retry}`;
    parts = Array.from({ length: cols / 2 }, (_, i) => xs.slice(i * 2, i * 2 + 2));
    if (differ(parts.map(v => v[1] - v[0]))) return tooMuch;
  } else if (kind === 'mcq') {
    // a much wider gap than between two options separates two answer boxes
    const narrow = Math.min(...gapsOf(xs));
    parts = [xs.slice(0, 1)];
    xs.slice(1).forEach((x, i) => { if (x - xs[i] > narrow * 1.5) parts.push([x]); else parts[parts.length - 1].push(x); });
    const n = parts[0].length;
    if (n < 2 || n > 5 || parts.some(v => v.length !== n)) return `Mỗi câu cần 2 đến 5 ô chọn và các khung phải giống nhau. ${retry}`;
  } else if (kind === 'num') {
    if (rows !== 10) return `Cần bấm ô số 0 và ô số 9 (đủ 10 hàng), máy đếm được ${rows} hàng. ${retry}`;
    // questions are separated by a wider gap than two digit columns
    const narrow = Math.min(...gapsOf(xs));
    parts = [xs.slice(0, 1)];
    xs.slice(1).forEach((x, i) => { if (x - xs[i] > narrow * 1.35) parts.push([x]); else parts[parts.length - 1].push(x); });
    if (parts.some(v => v.length < 2 || v.length !== parts[0].length)) return `Các câu trả lời số phải có số cột bằng nhau. ${retry}`;
  } else {
    if (differ(gapsOf(xs))) return tooMuch;
    if (rows !== 10 || cols > 12) return `Khung số cần đủ 10 hàng (0 đến 9), máy đếm được ${rows} hàng. ${retry}`;
  }
  return parts.map(v => ({
    rows, cols: v.length, first: { x: v[0], y: ys[0] }, last: { x: v[v.length - 1], y: ys[rows - 1] },
    ...(kind === 'num' ? aboveGrid(v, ys, bubbles) : {}),
  }));
}

/** Short label drawn on the photo, so neighbouring labels don't cover each other. */
function shortLabel(r: Region, start: number) {
  if (r.kind === 'mcq') return `${start}–${start + r.rows - 1}`;
  if (r.kind === 'tf') return `Đ/S ${(start - 1) / 4 + 1}`;
  if (r.kind === 'num') return `Số ${start}`;
  return r.kind === 'sbd' ? 'SBD' : r.kind === 'mactdt' ? 'Mã CTĐT' : r.kind === 'cccd' ? 'CCCD' : r.kind === 'tuchon' ? 'Tự chọn' : KINDS[r.kind].name;
}

/** An unsaved new template survives leaving the page or reloading it. */
interface Draft { name: string; image: string; bubbles: number[][]; regions: Region[]; zeroLast: boolean }
function readDraft(key: string): Draft | null {
  try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') as Draft | null; } catch { return null; }
}

async function errorText(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({})) as { detail?: unknown };
  const d = body.detail;
  if (typeof d === 'string') return d;
  if (d && typeof d === 'object' && 'errors' in d) return (d as { errors: string[] }).errors.join('; ');
  return `Máy chủ báo lỗi ${res.status}`;
}

// Wide screens: the column fits the window, so "Lưu" never needs scrolling to.
// Narrow screens: it simply follows the photo.
const PANEL_CSS = `
  .tpl-hint { display: none; }
  @media (max-width: 819px) {
    .tpl-hint { display: block; font-size: 13px; line-height: 1.6; color: #1E3A8A; background: #EFF6FF; border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
  }
  .tpl-panel { flex: 1 1 300px; max-width: 380px; display: flex; flex-direction: column; gap: 10px; }
  @media (min-width: 820px) {
    .tpl-panel { position: sticky; top: 12px; max-height: calc(100vh - 182px); }
    .tpl-marks { flex: 1 1 auto; min-height: 120px; overflow-y: auto; }
  }
`;

const input: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', border: '1.5px solid #D1D5DB', borderRadius: 8,
  padding: '8px 10px', fontSize: 14, fontFamily: 'inherit', background: '#fff', marginTop: 4,
};
const stepTitle: React.CSSProperties = { fontSize: 15, fontWeight: 700, color: '#1E1E1E', marginBottom: 8 };
const note: React.CSSProperties = { fontSize: 13, color: '#6B7280', lineHeight: 1.5 };

export default function TemplateBuilderPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = Number(params.get('templateId')) || null;
  const { user } = useAuth();
  const draftKey = `tpl-draft-${user?.id ?? ''}`;
  const [draft] = useState(() => (editId ? null : readDraft(draftKey)));
  const [zeroLast, setZeroLast] = useState(draft?.zeroLast ?? false);
  const [name, setName] = useState(draft?.name ?? '');
  const [image, setImage] = useState(draft?.image ?? '');
  const [bubbles, setBubbles] = useState<number[][]>(draft?.bubbles ?? []);
  const [zoom, setZoom] = useState(() => (window.innerWidth < 600 ? 2.5 : 1));
  const [manual, setManual] = useState(false);     // type the counts instead of counting bubbles
  const [hover, setHover] = useState<(Pt & { snapped: boolean }) | null>(null);
  const [regions, setRegions] = useState<Region[]>(draft?.regions ?? []);
  const [kind, setKind] = useState<Kind>('mcq');
  const [counts, setCounts] = useState<Record<Kind, number>>({ mcq: 10, tf: 1, num: 4, sbd: 8, made: 3, cccd: 12, cathi: 2, mactdt: 2, tuchon: 2 });
  const [countText, setCountText] = useState<string | null>(null);
  const [options, setOptions] = useState(4);
  const [first, setFirst] = useState<Pt | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [savedId, setSavedId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [trial, setTrial] = useState<[string, string][] | null>(null);

  const maxCount = kind === 'mcq' ? 50 : 12;
  const setCount = (text: string) => {
    // the box may be empty while typing; the last number stays until a new one is typed
    setCountText(text);
    const n = Math.floor(Number(text));
    if (n >= 1) setCounts(c => ({ ...c, [kind]: Math.min(maxCount, n) }));
    setFirst(null);
  };

  const used = (k: Kind) => isInfo(k) && regions.some(r => r.kind === k);
  const changed = () => { setDirty(true); setTrial(null); setError(''); };

  useEffect(() => {
    if (editId) return;
    try {
      if (image && savedId == null) sessionStorage.setItem(draftKey, JSON.stringify({ name, image, bubbles, regions, zeroLast }));
      else sessionStorage.removeItem(draftKey);
    } catch { /* storage full or blocked: the page still works */ }
  }, [editId, savedId, draftKey, name, image, bubbles, regions, zeroLast]);

  const unsaved = savedId != null && dirty;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  function startOver() {
    if (!window.confirm('Bỏ ảnh và các khung đang đánh dấu để làm lại?')) return;
    setImage(''); setBubbles([]); setRegions([]); setName(''); setFirst(null); setHover(null); setError('');
  }

  // "Sửa": bring back the saved regions; the photo isn't stored, so it is chosen again
  useEffect(() => {
    if (!editId) return;
    customFormsApi.get(editId).then(d => {
      const found = fromAreas(d.areas as unknown as Record<string, unknown>[]);
      if (!found) { navigate(`/app/template-coordinate?templateId=${editId}`, { replace: true }); return; }
      setName(d.name); setRegions(found.regions); setZeroLast(found.zeroLast); setSavedId(editId);
    }).catch(() => setError('Không mở được mẫu này.'));
  }, [editId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function upload(file: File) {
    setBusy('Đang căn thẳng ảnh…'); setError('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const res = await requestRaw('/api/v1/custom-forms/align-image', { method: 'POST', body: fd });
      if (!res.ok) { setError(await errorText(res)); return; }
      const d = await res.json() as { image: string; mime: string; bubbles?: number[][] };
      // a real sheet has bubbles lined up in rows and columns; noise doesn't
      const all = d.bubbles ?? [];
      const lined = all.filter(([x, y]) => all.filter(b => Math.abs(b[1] - y) <= 4).length >= 4
        && all.filter(b => Math.abs(b[0] - x) <= 4).length >= 4);
      if (lined.length < 20) {
        setError('Không thấy ô tròn nào trên ảnh này. Chọn ảnh phiếu trắc nghiệm, chụp thẳng và đủ sáng.');
        return;
      }
      setBubbles(d.bubbles ?? []);
      setImage(`data:${d.mime};base64,${d.image}`);
      if (savedId == null) setRegions([]);      // editing keeps the saved regions
      setFirst(null); changed();
    } catch { setError('Không tải được ảnh. Kiểm tra kết nối rồi thử lại.'); }
    finally { setBusy(''); }
  }

  function pick(e: React.MouseEvent<SVGSVGElement>) {
    if (used(kind)) return;
    const at = snap(pointer(e), bubbles);
    const p = { x: at.x, y: at.y };
    if (!first) { setFirst(p); setError(''); return; }
    let found: Block[];
    if (manual || bubbles.length === 0) {
      const { rows, cols } = shape(kind, counts[kind], options);
      if ((cols > 1 && p.x - first.x < 8) || (rows > 1 && p.y - first.y < 8)) {
        setError(`Điểm thứ hai phải là ${KINDS[kind].last}, nằm phía dưới, bên phải điểm đầu. Bấm lại.`);
        return;
      }
      found = [{ rows, cols, first, last: p }];
    } else {
      const counted = countGrid(kind, first, p, bubbles);
      if (typeof counted === 'string') { setError(counted); setFirst(null); return; }
      found = counted;
    }
    if (found.some(f => regions.some(r => overlaps(r, f)))) {
      setError('Khung này đè lên một khung đã đánh dấu. Bấm lại chỗ khác, hoặc xoá khung cũ trước.');
      setFirst(null);
      return;
    }
    setRegions(rs => {
      const next = Math.max(0, ...rs.map(r => r.id)) + 1;
      return [...rs, ...found.map((f, i) => ({ id: next + i, kind, ...f }))];
    });
    setFirst(null); changed();
  }

  async function save() {
    if (!name.trim()) { setError('Đặt tên cho mẫu trước khi lưu.'); return; }
    setBusy('Đang lưu…'); setError('');
    try {
      // the server updates a template of the same name — never do that by accident
      const { forms } = await customFormsApi.list();
      if (forms.some(f => f.name === name.trim() && f.id !== savedId)) {
        setError(`Đã có mẫu tên "${name.trim()}". Đặt tên khác, hoặc vào Danh sách mẫu bấm Sửa mẫu đó.`);
        return;
      }
      const res = await requestRaw('/api/v1/custom-forms/compile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), pageDimensions: PAGE, areas: toAreas(regions, zeroLast),
          ...(savedId != null ? { template_id: savedId } : {}) }),
      });
      if (!res.ok) { setError(await errorText(res)); return; }
      setSavedId((await res.json() as { id: number }).id);
      setDirty(false);
    } catch { setError('Không lưu được. Kiểm tra kết nối rồi thử lại.'); }
    finally { setBusy(''); }
  }

  async function tryGrade(file: File) {
    setBusy('Đang chấm thử…'); setError(''); setTrial(null);
    try {
      const fd = new FormData(); fd.append('image', file);
      const res = await requestRaw(`/api/v1/omr/debug-grade?template_id=${savedId}`, { method: 'POST', body: fd });
      if (!res.ok) { setError(await errorText(res)); return; }
      const d = await res.json() as { answers?: Record<string, unknown>; student_info?: Record<string, unknown>; sheet_match?: number | null };
      if (d.sheet_match != null && d.sheet_match < 0.75) {
        setError('Ảnh này không khớp với mẫu: máy không tìm đủ ô tròn. Chụp bằng chế độ quét tài liệu (tờ phiếu kín khung hình), hoặc kiểm tra lại các khung đã đánh dấu.');
        return;
      }
      setTrial(Object.entries({ ...d.student_info, ...d.answers })
        .map(([k, v]) => [k.replace(/^q(\d+)$/, 'Câu $1').replace(/^tf(\d+)$/, (_, n) => `Đ/S câu ${Math.ceil(Number(n) / 4)}${'abcd'[(Number(n) - 1) % 4]}`).replace(/^num_(\d+)$/, (_, id) => `Số câu ${numbered.find(x => x.r.id === Number(id))?.start ?? id}`).replace('SoBaoDanh', 'Số báo danh').replace('MaDe', 'Mã đề').replace('CaThi', 'Ca thi').replace('MaCTDT', 'Mã CTĐT').replace('TuChon', 'Môn tự chọn'), v ? String(v) : 'trống']));
    } catch { setError('Không chấm được ảnh này.'); }
    finally { setBusy(''); }
  }

  const numbered = withNumbers(regions);
  const k = KINDS[kind];

  return (
    <div>
      <PageHeader title={editId ? 'Sửa mẫu phiếu' : 'Tạo mẫu phiếu'} subtitle="Tải ảnh phiếu, đánh dấu các khung tô, rồi lưu."
        actions={<>
          {!editId && image && <Button size="sm" variant="secondary" onClick={startOver}>Làm lại từ đầu</Button>}
          <Button size="sm" variant="secondary" onClick={() => { if (!unsaved || window.confirm('Thay đổi chưa lưu. Vẫn rời trang?')) navigate('/app/templates'); }}>Danh sách mẫu</Button>
        </>} />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, padding: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 420px', maxWidth: 760, minWidth: 0 }}>
          {error && <div role="alert" style={{ ...note, position: 'sticky', top: 8, zIndex: 5, boxShadow: '0 2px 10px rgba(0,0,0,0.12)', color: '#B91C1C', background: '#FEF2F2', borderRadius: 8, padding: '10px 12px', marginBottom: 10 }}>{error}</div>}
          {busy && <div style={{ ...note, marginBottom: 10 }}>{busy}</div>}
          {!image ? (
            <Card style={{ padding: 32, textAlign: 'center' }}>
              <div style={stepTitle}>1. Chọn ảnh phiếu trống hoặc phiếu mẫu</div>
              {savedId != null && regions.length > 0 && <div style={{ ...note, marginBottom: 8 }}>Chọn lại ảnh phiếu để thấy các khung đã đánh dấu.</div>}
              <div style={{ ...note, marginBottom: 14 }}>Ảnh JPG hoặc PNG. Nên dùng chế độ quét tài liệu của điện thoại: tờ phiếu kín khung hình, đủ 4 góc, không lẫn mặt bàn.</div>
              <input type="file" accept="image/jpeg,image/png" onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
            </Card>
          ) : (
            <>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={note}>Phóng to:</span>
              {[1, 1.5, 2.5].map(z => (
                <Button key={z} size="sm" variant={zoom === z ? 'primary' : 'secondary'} onClick={() => setZoom(z)}>{z === 1 ? 'Vừa màn hình' : `${z}×`}</Button>
              ))}
            </div>
            <div className="tpl-hint">
              {used(kind) ? `${k.name} đã được đánh dấu.` : <>{k.name}: bấm <b>{first ? k.last : k.first}</b></>}
              {first && <button type="button" onClick={() => { setFirst(null); setError(''); }} style={{ marginLeft: 8, font: 'inherit', background: '#fff', border: '1px solid #93C5FD', borderRadius: 6 }}>Bỏ điểm vừa bấm</button>}
            </div>
            <div style={zoom > 1 ? { overflow: 'auto', maxHeight: '70vh', border: '1px solid #E5E7EB' } : undefined}>
            <div style={{ position: 'relative', width: `${zoom * 100}%` }}>
              <img src={image} alt="Phiếu đã căn thẳng" style={{ display: 'block', width: '100%' }} />
              <svg viewBox={`0 0 ${PAGE[0]} ${PAGE[1]}`} onClick={pick}
                onPointerMove={e => setHover(e.pointerType === 'mouse' ? snap(pointer(e), bubbles) : null)} onPointerLeave={() => setHover(null)}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'crosshair' }}>
                {numbered.map(({ r, start }) => {
                  const g = grid(r);
                  return (
                    <g key={r.id} fill="none" stroke="#C8102E" strokeWidth={2}>
                      {Array.from({ length: r.rows * r.cols }, (_, i) => (
                        <circle key={i} cx={r.first.x + (i % r.cols) * g.hgap} cy={r.first.y + Math.floor(i / r.cols) * g.vgap} r={g.size / 2} />
                      ))}
                      {[...(r.commas ?? []).map(c => [c, 1]), ...(r.sign ? [[0, r.commas?.length ? 2 : 1]] : [])].map(([c, up]) => (
                        <circle key={`h${c}-${up}`} cx={r.first.x + c * g.hgap} cy={r.first.y - up * g.vgap} r={g.size / 2} />
                      ))}
                      <text x={Math.min(PAGE[0] - 45, Math.max(45, (r.first.x + r.last.x) / 2))} textAnchor="middle"
                        y={r.first.y - g.size - g.vgap * ((r.sign ? 1 : 0) + (r.commas?.length ? 1 : 0))} fill="#C8102E" stroke="#fff" strokeWidth={5} paintOrder="stroke" fontSize={18} fontWeight={700}>{shortLabel(r, start)}</text>
                    </g>
                  );
                })}
                {first && <circle cx={first.x} cy={first.y} r={7} fill="#1D4ED8" />}
                {hover && !used(kind) && <>
                  {hover.snapped && <circle cx={hover.x} cy={hover.y} r={13} fill="none" stroke="#1D4ED8" strokeWidth={3} pointerEvents="none" />}
                  <Loupe image={image} at={hover} />
                </>}
              </svg>
            </div>
            </div>
            </>
          )}
        </div>

        <style>{PANEL_CSS}</style>
        <div className="tpl-panel">
          {image && (
            <Card className="tpl-marks" style={{ padding: 12 }}>
              <div style={stepTitle}>2. Đánh dấu các khung trên phiếu</div>
              <div style={{ ...note, marginBottom: 6 }}>Khung này là gì?</div>
              <select aria-label="Loại khung" style={input} value={kind} onChange={e => { setKind(e.target.value as Kind); setCountText(null); setFirst(null); setError(''); }}>
                {(Object.keys(KINDS) as Kind[]).map(x => <option key={x} value={x}>{KINDS[x].name}</option>)}
              </select>
              <div style={{ ...note, marginTop: 4 }}>{k.hint}</div>
              {isInfo(kind) && (
                <label style={{ ...note, display: 'block', marginTop: 8 }}>Chữ số in trên phiếu
                  <select style={input} value={zeroLast ? '1' : '0'} onChange={e => { setZeroLast(e.target.value === '1'); changed(); }}>
                    <option value="0">Từ 0 đến 9</option>
                    <option value="1">Từ 1 đến 9, rồi đến 0</option>
                  </select>
                </label>
              )}
              {bubbles.length > 0 && (
                <label style={{ ...note, display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={manual} onChange={e => { setManual(e.target.checked); setFirst(null); setError(''); }} />
                  Tự nhập số câu / số cột (khi máy đếm sai)
                </label>
              )}
              {(manual || bubbles.length === 0) && kind !== 'tf' && kind !== 'num' && (
                <label style={{ ...note, display: 'block', marginTop: 8 }}>{kind === 'mcq' ? 'Khung có bao nhiêu câu?' : 'Có bao nhiêu chữ số?'}
                  <input type="number" min={1} max={maxCount} style={input} value={countText ?? counts[kind]}
                    onChange={e => setCount(e.target.value)} onBlur={() => setCountText(null)} />
                </label>
              )}
              {(manual || bubbles.length === 0) && kind === 'mcq' && (
                <label style={{ ...note, display: 'block', marginTop: 8 }}>Mỗi câu có mấy ô chọn?
                  <select style={input} value={options} onChange={e => { setOptions(Number(e.target.value)); setFirst(null); }}>
                    {[2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              )}
              <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 8, background: '#EFF6FF', fontSize: 14, color: '#1E3A8A' }}>
                {used(kind) ? `${k.name} đã được đánh dấu.` : !first ? <>Bấm vào giữa <b>{k.first}</b>.</> : <>Bấm vào giữa <b>{k.last}</b>.</>}
                {first && !used(kind) && (
                  <div style={{ marginTop: 6 }}>
                    <Button size="sm" variant="secondary" onClick={() => { setFirst(null); setError(''); }}>Bấm nhầm? Bỏ điểm vừa bấm</Button>
                  </div>
                )}
              </div>

              <label style={{ ...note, display: 'block', marginTop: 8 }}>{savedId == null ? 'Đổi ảnh khác (xoá các khung đã đánh dấu)' : 'Đổi ảnh khác'}
                <input type="file" accept="image/jpeg,image/png" style={input} onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
              </label>
            </Card>
          )}

          {regions.length > 0 && (
            <Card style={{ padding: 12, flexShrink: 0 }}>
              <div style={stepTitle}>3. Đặt tên và lưu</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 104, overflowY: 'auto', marginBottom: 8 }}>
                {numbered.map(({ r, title }) => (
                  <button key={r.id} type="button" aria-label={`Xoá ${title}`} title={`Xoá ${title}`}
                    onClick={() => { setRegions(rs => rs.filter(x => x.id !== r.id)); changed(); }}
                    style={{ border: '1px solid #E5E7EB', borderRadius: 999, background: '#F9FAFB', padding: '4px 10px', fontSize: 12.5, fontFamily: 'inherit', cursor: 'pointer', color: '#374151' }}>
                    {r.kind === 'mcq' ? `Câu ${title.split('câu ')[1]} (${r.cols} ô)` : title} <span style={{ color: '#C8102E', fontWeight: 700 }}>×</span>
                  </button>
                ))}
              </div>
              <input aria-label="Tên mẫu" style={{ ...input, marginTop: 0, marginBottom: 8 }} value={name} maxLength={100} placeholder="Tên mẫu, ví dụ: Phiếu giữa kỳ Toán"
                onChange={e => { setName(e.target.value); setDirty(true); }} />
              <Button onClick={save} disabled={!!busy}>{savedId == null ? 'Lưu mẫu' : 'Lưu thay đổi'}</Button>
              {savedId != null && !dirty && (
                <>
                  <div style={{ ...note, color: '#047857', marginTop: 8 }}>Đã lưu. Chọn ảnh một phiếu đã tô để kiểm tra máy đọc đúng chưa.</div>
                  <input type="file" accept="image/jpeg,image/png" style={input} onChange={e => { if (e.target.files?.[0]) tryGrade(e.target.files[0]); e.target.value = ''; }} />
                </>
              )}
              {trial && (
                <div style={{ marginTop: 10, maxHeight: 96, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 4, fontSize: 13 }}>
                  {trial.map(([label, value]) => <div key={label}>{label}: <b>{value}</b></div>)}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
