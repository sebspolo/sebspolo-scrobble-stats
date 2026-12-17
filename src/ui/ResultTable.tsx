import type { Result, Value } from '../db';

const NUMERIC = /^(Int|Float|Decimal|Uint)/;

export function ResultTable({
  result,
  sort,
  desc,
  onSort,
  onRowClick,
  rowTitle,
  offset = 0,
}: {
  result: Result;
  sort?: string;
  desc?: boolean;
  onSort?: (col: string) => void;
  onRowClick?: (row: Record<string, Value>) => void;
  rowTitle?: string;
  offset?: number;
}) {
  const numeric = result.types.map((t) => NUMERIC.test(t));
  return (
    <div class="tablewrap">
      <table>
        <thead>
          <tr>
            <th class="rank">#</th>
            {result.columns.map((c, i) => (
              <th
                class={(numeric[i] ? 'num ' : '') + (onSort ? 'sortable' : '')}
                onClick={() => onSort?.(c)}
              >
                {c.replace(/_/g, ' ')}
                {sort === c ? (desc ? ' ▼' : ' ▲') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, r) => (
            <tr
              class={onRowClick ? 'clickable' : ''}
              title={rowTitle}
              onClick={() => onRowClick?.(Object.fromEntries(result.columns.map((c, i) => [c, row[i]])))}
            >
              <td class="rank">{offset + r + 1}</td>
              {row.map((v, i) => (
                <td class={numeric[i] ? 'num' : ''}>{v == null ? '' : typeof v === 'number' ? v.toLocaleString() : String(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.rows.length === 0 && <div class="empty">No results.</div>}
    </div>
  );
}
