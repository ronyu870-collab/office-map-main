import type { ReactNode } from "react";
import type { SlideContent } from "@/src/lib/pitch/contracts/content";
import styles from "./library.module.css";

export function PitchContentPreview({ content, showTitle = true, label = "内容预览", renderImage }: {
  content: SlideContent;
  showTitle?: boolean;
  label?: string;
  renderImage?: (id: string, version: number, alt: string) => ReactNode;
}) {
  const table = (columns: string[], rows: (string | number | null | undefined)[][]) => (
    <div className={styles.table}>
      <table>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <section className={styles.contentPreview} aria-label={label}>
      {showTitle && <h3>{content.title}</h3>}
      {content.subtitle && <p>{content.subtitle}</p>}
      {content.blocks.map((b, i) => (
        <div key={i}>
          {b.kind === "paragraph" ? (
            <p style={{ whiteSpace: "pre-wrap" }}>{b.text}</p>
          ) : b.kind === "table" ? (
            table(b.columns, b.rows)
          ) : b.kind === "chart" ? (
            table(
              [
                "分类",
                ...(b.xAxis ? [b.xAxis.label + (b.xAxis.unit ? `（${b.xAxis.unit}）` : "")] : []),
                ...b.series.map(
                  (s) => s.name + (s.unit ? `（${s.unit}）` : ""),
                ),
              ],
              b.categories.map((c, j) => [
                c,
                ...(b.xAxis ? [b.xAxis.values[j]] : []),
                ...b.series.map((s) => s.values[j]),
              ]),
            )
          ) : b.kind === "metric" ? (
            <p>
              {b.label}：{b.value ?? "—"} {b.unit}
              {b.yoy !== undefined ? ` · 同比 ${b.yoy ?? "—"}` : ""}
              {b.qoq !== undefined ? ` · 环比 ${b.qoq ?? "—"}` : ""}
            </p>
          ) : b.kind === "team" ? (
            b.members.map((m, j) => (
              <div key={j}>
                <p>{m.name} · {m.title}<br />{m.biography}</p>
                {m.mediaAssetId && m.mediaVersion && renderImage?.(m.mediaAssetId, m.mediaVersion, m.name)}
              </div>
            ))
          ) : b.kind === "case" ? (
            <p>
              {b.title}
              <br />
              挑战：{b.challenge}
              <br />
              策略：{b.approach}
              <br />
              成果：{b.outcome}
            </p>
          ) : b.kind === "timeline" ? (
            b.entries.map((e, j) => (
              <p key={j}>
                {e.date} · {e.title}
                <br />
                {e.description}
              </p>
            ))
          ) : b.kind === "insight" ? (
            <p>
              {b.claim}
              <br />
              {b.basis}
              <br />
              {b.limitations.join("；")}
            </p>
          ) : b.kind === "image" ? (
            <figure>
              {renderImage?.(b.mediaAssetId, b.mediaVersion, b.alt) ?? <p>图片：{b.alt}</p>}
              {(b.caption || b.credit) && <figcaption>{[b.caption, b.credit].filter(Boolean).join(" · ")}</figcaption>}
            </figure>
          ) : b.kind === "map" ? (
            table(
              ["地图点位", "经度", "纬度"],
              (b.points ?? []).map((p) => [p.label, p.longitude, p.latitude]),
            )
          ) : null}
        </div>
      ))}
      <section aria-label="素材来源">
        <h3>素材来源</h3>
        {content.dataAsOf && <p>资料日期：{content.dataAsOf}</p>}
        <ul>
          {content.sources.map(({ id, label, locator, dataAsOf }) => (
            <li key={id}>{[label, !label.includes(locator) && locator, dataAsOf !== content.dataAsOf && dataAsOf].filter(Boolean).join(" · ")}</li>
          ))}
        </ul>
      </section>
    </section>
  );
}
