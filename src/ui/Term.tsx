import { GLOSSARY } from '../edu/glossary';

/** Termen cu explicație la trecerea cursorului. */
export function Term({ k, children }: { k: string; children?: React.ReactNode }) {
  const g = GLOSSARY[k];
  return (
    <span className="term" tabIndex={0}>
      {children ?? g?.termen ?? k}
      <span className="term-tip" role="tooltip"><b>{g?.termen}</b><br />{g?.text}</span>
    </span>
  );
}
