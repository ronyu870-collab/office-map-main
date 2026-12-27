import Image from 'next/image';
import type { ReactNode } from 'react';
import styles from './reader.module.css';

export function ReaderOpening({ photo, alt, children }: { photo: string; alt: string; children: ReactNode }) {
  return (
    <div className={styles.opening}>
      <div className={styles.lead}>{children}</div>
      <div className={styles.photo}><Image src={photo} alt={alt} fill unoptimized loading="eager" /></div>
    </div>
  );
}

export function ReaderTable({ title, columns, rows }: {
  title: string; columns: readonly string[]; rows: readonly (readonly ReactNode[])[];
}) {
  return (
    <div className={styles.tableScroll} role="region" tabIndex={0} aria-label={title}>
      <table>
        <caption>{title}</caption>
        <thead><tr>{columns.map(label => {
          const unit = label.indexOf('（');
          return <th key={label} scope="col">{unit < 0 ? label :
            <>{label.slice(0, unit)}<span className={styles.tableUnit}>{label.slice(unit)}</span></>}</th>;
        })}</tr></thead>
        <tbody>{rows.map((row, i) => (
          <tr key={i}>{row.map((cell, j) => j === 0
            ? <th scope="row" key={j}>{cell}</th>
            : <td key={j}>{cell}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}
