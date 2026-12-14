import {memo} from 'react';
import {Handle, Position} from '@xyflow/react';
import {relHandleId} from './TableNode';
import {tableMetrics, type MatrixInput} from '../../packages/gobi/src/model/tableWidth';

/* ---------------------------------------------------------------------------
   P2 (R6 §d) — the MATRIX reading of the `table` node: a dark bordered grid
   with a header row, value rows and single-cell BAND rows spanning all
   columns. ONE table kind, two readings — this is the reading half; the
   measure half is tableMetrics's matrix branch and the anchor half is
   matrixRelRowY, so the three cannot drift.

   GEOMETRY CONTRACT (the cross-phase invariant): every row is exactly
   `var(--rH)` tall (the density var the CSS pins to TABLE_METRICS.row), and
   each data row renders its handle pair (`left_rel_c<i>` / `right_rel_c<i>`)
   centred IN that row — so an edge endpoint lands on the centre of the row
   its handle names, the same number tableRowCentreY(i, …, preRows=1)
   computes for the exporter. Asserted by checks/round-gobi-matrix.mjs D5b
   (live canvas, ±0.5px per row) and D5 (export e2e on the corpus file).

   SEPARATORS, NOT BORDERS (P2-REPAIR t_b4d49c8d): an absolutely positioned
   handle's containing block is its row's PADDING box, so a border on the row
   shifts the handle centre off the row's geometric centre by half the border
   width — the +1px drift the P2 review measured (78 modelled vs 79 painted).
   Borderless rows keep padding box == border box, so the handle lands EXACTLY
   on the modelled y; each row paints its 1px separator line as an absolute
   child instead. Pixel-identical chrome, exact geometry.

   The column TRACKS are proportions (`fr`), not px: every track in the width
   model is `len * mono(name * scale)` — one shared factor — so the
   proportions are density- and scale-independent and the painted grid fills
   the node's width exactly at any density.

   INLINE STYLES ONLY: the card's chrome (borders, surface, head) comes from
   `.tnode`; the grid adds zero styles.css lines.
--------------------------------------------------------------------------- */

type Props = {
  nodeId: string;
  matrix: {header: string[]; rows: {cells: string[]; band?: true}[]};
};

const cellStyle: React.CSSProperties = {
  fontFamily: 'var(--mono)', fontSize: 'var(--fName, 12px)',
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  display: 'flex', alignItems: 'center', minHeight: 0,
};
const labelAlign: React.CSSProperties = {justifyContent: 'flex-start', color: 'var(--dim)'};
const valueAlign: React.CSSProperties = {justifyContent: 'center', color: 'var(--fg)'};
/* the 1px row separator, painted as an absolute child (see the contract note
 * above: a real border would shift the handle's padding-box centre). */
const rowSep: React.CSSProperties = {
  position: 'absolute', left: 0, right: 0, top: 0, height: 1,
  background: 'var(--border)', pointerEvents: 'none',
};

const Node = memo(({nodeId, matrix}: Props) => {
  /* the track PROPORTIONS from the ONE measure (density-free: the shared mono
   * factor cancels, so the fr ratios are the model's ratios). */
  const tracks = tableMetrics({matrix: matrix as MatrixInput}).tracks ?? [];
  const grid = {display: 'grid', gridTemplateColumns: (tracks.length ? tracks : matrix.header.map(() => 1)).map((t) => `${t}fr`).join(' ')} as React.CSSProperties;
  return (
    <div aria-label="matrix">
      {/* the header row — row 1 of the block, never data; its separator child
          replaces the container border (see the contract note above) */}
      <div style={{...grid, height: 'var(--rH, 28px)', position: 'relative'}}>
        <div aria-hidden style={rowSep} />
        {matrix.header.map((h, i) => (
          <div key={`h${i}`} style={{...cellStyle, ...(i === 0 ? labelAlign : valueAlign), fontWeight: 650}}>
            {h}
          </div>
        ))}
      </div>
      {matrix.rows.map((r, i) => {
        const band = r.band === true;
        const rowStyle: React.CSSProperties = band
          ? {display: 'block', gridColumn: '1 / -1'}
          : grid;
        return (
          <div
            key={`r${i}`}
            style={{
              ...rowStyle,
              height: 'var(--rH, 28px)',
              position: 'relative',
              ...(band ? {background: 'color-mix(in srgb, var(--nc) 8%, transparent)'} : {}),
            }}
            data-band={band || undefined}
          >
            <div aria-hidden style={rowSep} />
            {(band ? [r.cells[0] ?? ''] : r.cells).map((c, j) => (
              <div key={`c${j}`} style={{...cellStyle, ...(band || j === 0 ? labelAlign : valueAlign), color: band || j === 0 ? 'var(--dim)' : 'var(--fg)'}}>
                {c}
              </div>
            ))}
            {/* the row's handle pair — INSIDE the row, which is position:relative
                and borderless, so RF centres them on this row's geometric y
                (the ERD ids, one pair per data row) */}
            <Handle type="target" position={Position.Left} id={relHandleId('left', `c${i + 1}`)} className="tnode-h" isConnectable />
            <Handle type="source" position={Position.Right} id={relHandleId('right', `c${i + 1}`)} className="tnode-h" isConnectable />
          </div>
        );
      })}
    </div>
  );
});

Node.displayName = 'MatrixGrid';
export default Node;
