/**
 * TemplateBuilderPage.tsx — tạo mẫu phiếu cho thầy cô (2026-12-23).
 *
 * "t cần giao diện dễ dùng, dễ hiểu": 3 bước trên một màn hình — tải ảnh phiếu,
 * đánh dấu từng vùng bằng 2 lần bấm (tâm ô đầu, tâm ô cuối), lưu rồi chấm thử.
 * Lưới ô được tính từ 2 điểm đó và gửi đi đúng định dạng của màn đo toạ độ cũ
 * (TemplateCoordinatePage, vẫn dùng để sửa mẫu đã lưu và cho phiếu đặc biệt).
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import PageHeader from '../components/layout/PageHeader';
import { requestRaw } from '../services/apiClient';
import { fieldToPayload, type FieldDef, type FieldMeasurement } from './TemplateCoordinatePage';

const PAGE: [number, number] = [1000, 1414];

type Kind = 'mcq' | 'tf' | 'sbd' | 'made';
type Pt = { x: number; y: number };
interface Region { id: number; kind: Kind; rows: number; cols: number; first: Pt; last: Pt }

const KINDS: Record<Kind, { name: string; hint: string; first: string; last: string }> = {
  mcq:  { name: 'Trắc nghiệm A B C D', hint: 'Một cột câu hỏi liền nhau', first: 'ô A của câu đầu', last: 'ô cuối của câu cuối' },
  tf:   { name: 'Đúng / Sai', hint: 'Một câu gồm 4 ý a, b, c, d', first: 'ô Đúng của ý a', last: 'ô Sai của ý d' },
  sbd:  { name: 'Số báo danh', hint: 'Các cột chữ số 0–9', first: 'ô số 0 cột đầu', last: 'ô số 9 cột cuối' },
  made: { name: 'Mã đề', hint: 'Các cột chữ số 0–9', first: 'ô số 0 cột đầu', last: 'ô số 9 cột cuối' },
};

function shape(kind: Kind, count: number, options: number): { rows: number; cols: number } {
  if (kind === 'mcq') return { rows: count, cols: options };
  if (kind === 'tf') return { rows: 4, cols: 2 };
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

/** Numbers the questions in the order the regions were added. */
function withNumbers(regions: Region[]) {
  let mcq = 1, tf = 1;
  return regions.map(r => {
    if (r.kind === 'mcq') { const start = mcq; mcq += r.rows; return { r, start, title: `Trắc nghiệm, câu ${start}–${start + r.rows - 1}` }; }
    if (r.kind === 'tf')  { const n = tf; tf += 1; return { r, start: (n - 1) * 4 + 1, title: `Đúng/Sai, câu ${n}` }; }
    return { r, start: 1, title: `${KINDS[r.kind].name}, ${r.cols} cột` };
  });
}

function toAreas(regions: Region[]) {
  return withNumbers(regions).flatMap(({ r, start, title }) => {
    const { hgap, vgap, size } = grid(r);
    const info = r.kind === 'sbd' || r.kind === 'made';
    const def: FieldDef = {
      key: r.kind === 'sbd' ? 'SoBaoDanh' : r.kind === 'made' ? 'MaDe' : `${r.kind}_${r.id}`,
      label: title, shortLabel: info ? KINDS[r.kind].name : title, group: info ? 'info' : 'mcq',
      fieldType: info ? 'QTYPE_INT' : r.kind === 'tf' ? 'QTYPE_TRUE_FALSE' : 'QTYPE_MCQ4',
      rows: r.rows, cols: r.cols, color: '#C8102E',
      labelPrefix: r.kind === 'mcq' ? 'q' : r.kind, labelStart: start, includeInAnswerKey: !info,
    };
    const fm: FieldMeasurement = {
      box: [
        Math.max(0, Math.round(r.first.x - hgap / 2)), Math.max(0, Math.round(r.first.y - vgap / 2)),
        Math.min(PAGE[0], Math.round(r.last.x + hgap / 2)), Math.min(PAGE[1], Math.round(r.last.y + vgap / 2)),
      ],
      origin: [Math.round(r.first.x - size / 2), Math.round(r.first.y - size / 2)],
      bubbleDimensions: [size, size], hgap, vgap, rows: r.rows, cols: r.cols,
    };
    return fieldToPayload(def, fm, PAGE);
  });
}

async function errorText(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({})) as { detail?: unknown };
  const d = body.detail;
  if (typeof d === 'string') return d;
  if (d && typeof d === 'object' && 'errors' in d) return (d as { errors: string[] }).errors.join('; ');
  return `Máy chủ báo lỗi ${res.status}`;
}

const input: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', border: '1.5px solid #D1D5DB', borderRadius: 8,
  padding: '8px 10px', fontSize: 14, fontFamily: 'inherit', background: '#fff', marginTop: 4,
};
const stepTitle: React.CSSProperties = { fontSize: 15, fontWeight: 700, color: '#1E1E1E', marginBottom: 8 };
const note: React.CSSProperties = { fontSize: 13, color: '#6B7280', lineHeight: 1.5 };

export default function TemplateBuilderPage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [regions, setRegions] = useState<Region[]>([]);
  const [kind, setKind] = useState<Kind>('mcq');
  const [counts, setCounts] = useState<Record<Kind, number>>({ mcq: 10, tf: 1, sbd: 8, made: 3 });
  const [options, setOptions] = useState(4);
  const [first, setFirst] = useState<Pt | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [savedId, setSavedId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [trial, setTrial] = useState<[string, string][] | null>(null);

  const used = (k: Kind) => (k === 'sbd' || k === 'made') && regions.some(r => r.kind === k);
  const changed = () => { setDirty(true); setTrial(null); setError(''); };

  async function upload(file: File) {
    setBusy('Đang căn thẳng ảnh…'); setError('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const res = await requestRaw('/api/v1/custom-forms/align-image', { method: 'POST', body: fd });
      if (!res.ok) { setError(await errorText(res)); return; }
      const d = await res.json() as { image: string; mime: string };
      setImage(`data:${d.mime};base64,${d.image}`);
      setRegions([]); setFirst(null); changed();
    } catch { setError('Không tải được ảnh. Kiểm tra kết nối rồi thử lại.'); }
    finally { setBusy(''); }
  }

  function pick(e: React.MouseEvent<SVGSVGElement>) {
    if (used(kind)) return;
    const box = e.currentTarget.getBoundingClientRect();
    const p = { x: (e.clientX - box.left) / box.width * PAGE[0], y: (e.clientY - box.top) / box.height * PAGE[1] };
    if (!first) { setFirst(p); setError(''); return; }
    const { rows, cols } = shape(kind, counts[kind], options);
    if ((cols > 1 && p.x - first.x < 8) || (rows > 1 && p.y - first.y < 8)) {
      setError(`Điểm thứ hai phải là ${KINDS[kind].last}, nằm phía dưới, bên phải điểm đầu. Bấm lại.`);
      return;
    }
    setRegions(rs => [...rs, { id: Math.max(0, ...rs.map(r => r.id)) + 1, kind, rows, cols, first, last: p }]);
    setFirst(null); changed();
  }

  async function save() {
    if (!name.trim()) { setError('Đặt tên cho mẫu trước khi lưu.'); return; }
    setBusy('Đang lưu…'); setError('');
    try {
      const res = await requestRaw('/api/v1/custom-forms/compile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), pageDimensions: PAGE, areas: toAreas(regions),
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
      const d = await res.json() as { answers?: Record<string, unknown>; student_info?: Record<string, unknown> };
      setTrial(Object.entries({ ...d.student_info, ...d.answers })
        .map(([k, v]) => [k.replace(/^q(\d+)$/, 'Câu $1').replace('SoBaoDanh', 'Số báo danh').replace('MaDe', 'Mã đề'), v ? String(v) : 'trống']));
    } catch { setError('Không chấm được ảnh này.'); }
    finally { setBusy(''); }
  }

  const numbered = withNumbers(regions);
  const k = KINDS[kind];

  return (
    <div>
      <PageHeader title="Tạo mẫu phiếu" subtitle="Tải ảnh phiếu, đánh dấu các vùng tô, rồi lưu."
        actions={<Button size="sm" variant="secondary" onClick={() => navigate('/app/templates')}>Danh sách mẫu</Button>} />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, padding: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 420px', maxWidth: 760, minWidth: 0 }}>
          {error && <div role="alert" style={{ ...note, color: '#B91C1C', background: '#FEF2F2', borderRadius: 8, padding: '10px 12px', marginBottom: 10 }}>{error}</div>}
          {busy && <div style={{ ...note, marginBottom: 10 }}>{busy}</div>}
          {!image ? (
            <Card style={{ padding: 32, textAlign: 'center' }}>
              <div style={stepTitle}>Chọn ảnh phiếu trống hoặc phiếu mẫu</div>
              <div style={{ ...note, marginBottom: 14 }}>Ảnh JPG hoặc PNG, chụp thẳng, thấy đủ 4 góc phiếu.</div>
              <input type="file" accept="image/jpeg,image/png" onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
            </Card>
          ) : (
            <div style={{ position: 'relative' }}>
              <img src={image} alt="Phiếu đã căn thẳng" style={{ display: 'block', width: '100%' }} />
              <svg viewBox={`0 0 ${PAGE[0]} ${PAGE[1]}`} onClick={pick}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'crosshair' }}>
                {numbered.map(({ r, title }) => {
                  const g = grid(r);
                  return (
                    <g key={r.id} fill="none" stroke="#C8102E" strokeWidth={2}>
                      {Array.from({ length: r.rows * r.cols }, (_, i) => (
                        <circle key={i} cx={r.first.x + (i % r.cols) * g.hgap} cy={r.first.y + Math.floor(i / r.cols) * g.vgap} r={g.size / 2} />
                      ))}
                      <text x={r.first.x > 700 ? r.last.x + g.size / 2 : r.first.x - g.size / 2} textAnchor={r.first.x > 700 ? 'end' : 'start'}
                        y={r.first.y - g.size} fill="#C8102E" stroke="#fff" strokeWidth={5} paintOrder="stroke" fontSize={18} fontWeight={700}>{title}</text>
                    </g>
                  );
                })}
                {first && <circle cx={first.x} cy={first.y} r={7} fill="#1D4ED8" />}
              </svg>
            </div>
          )}
        </div>

        <div style={{ flex: '1 1 300px', maxWidth: 380, position: 'sticky', top: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Card style={{ padding: 16 }}>
            <div style={stepTitle}>1. Tên mẫu</div>
            <input style={{ ...input, marginTop: 0 }} value={name} maxLength={100} placeholder="Ví dụ: Phiếu giữa kỳ Toán"
              onChange={e => { setName(e.target.value); setDirty(true); }} />
            {image && (
              <label style={{ ...note, display: 'block', marginTop: 8 }}>Đổi ảnh khác (xoá các vùng đã đánh dấu)
                <input type="file" accept="image/jpeg,image/png" style={input} onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
              </label>
            )}
          </Card>

          {image && (
            <Card style={{ padding: 16 }}>
              <div style={stepTitle}>2. Đánh dấu vùng</div>
              <select aria-label="Loại vùng" style={input} value={kind} onChange={e => { setKind(e.target.value as Kind); setFirst(null); setError(''); }}>
                {(Object.keys(KINDS) as Kind[]).map(x => <option key={x} value={x}>{KINDS[x].name}</option>)}
              </select>
              <div style={{ ...note, marginTop: 4 }}>{k.hint}</div>
              {kind !== 'tf' && (
                <label style={{ ...note, display: 'block', marginTop: 8 }}>{kind === 'mcq' ? 'Số câu trong cột' : 'Số cột chữ số'}
                  <input type="number" min={1} max={kind === 'mcq' ? 50 : 12} style={input} value={counts[kind]}
                    onChange={e => { setCounts(c => ({ ...c, [kind]: Math.min(50, Math.max(1, Number(e.target.value) || 1)) })); setFirst(null); }} />
                </label>
              )}
              {kind === 'mcq' && (
                <label style={{ ...note, display: 'block', marginTop: 8 }}>Số lựa chọn mỗi câu
                  <select style={input} value={options} onChange={e => { setOptions(Number(e.target.value)); setFirst(null); }}>
                    {[2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              )}
              <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 8, background: '#EFF6FF', fontSize: 14, color: '#1E3A8A' }}>
                {used(kind) ? `${k.name} đã được đánh dấu.` : !first ? <>Bấm vào giữa <b>{k.first}</b>.</> : <>Bấm vào giữa <b>{k.last}</b>.</>}
              </div>
              <div style={{ ...note, marginTop: 6 }}>
                Phiếu có phần trả lời ngắn (số thập phân)? <button type="button" onClick={() => navigate('/app/template-coordinate')}
                  style={{ border: 'none', background: 'none', padding: 0, color: '#C8102E', cursor: 'pointer', font: 'inherit', textDecoration: 'underline' }}>Dùng màn đo thủ công</button>
              </div>

              {numbered.map(({ r, title }) => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: '1px solid #F3F4F6', fontSize: 13 }}>
                  <span>{title}</span>
                  <Button size="sm" variant="secondary" onClick={() => { setRegions(rs => rs.filter(x => x.id !== r.id)); changed(); }}>Xoá</Button>
                </div>
              ))}
            </Card>
          )}

          {regions.length > 0 && (
            <Card style={{ padding: 16 }}>
              <div style={stepTitle}>3. Lưu và chấm thử</div>
              <Button onClick={save} disabled={!!busy}>{savedId == null ? 'Lưu mẫu' : 'Lưu thay đổi'}</Button>
              {savedId != null && !dirty && (
                <>
                  <div style={{ ...note, color: '#047857', marginTop: 8 }}>Đã lưu. Chọn ảnh một phiếu đã tô để kiểm tra máy đọc đúng chưa.</div>
                  <input type="file" accept="image/jpeg,image/png" style={input} onChange={e => { if (e.target.files?.[0]) tryGrade(e.target.files[0]); e.target.value = ''; }} />
                </>
              )}
              {trial && (
                <div style={{ marginTop: 10, maxHeight: 260, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 4, fontSize: 13 }}>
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
