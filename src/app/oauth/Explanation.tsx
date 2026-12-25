import styles from '@/app/login/Login.module.css';

interface ExplanationProps {
  title: string;
  body: string;
  /** What to do next, if we can offer it. */
  children?: React.ReactNode;
}

/**
 * Why an app cannot connect, and what to do about it.
 *
 * @param props - {@link ExplanationProps}
 * @returns The card's content.
 */
export function Explanation({ title, body, children }: ExplanationProps): React.ReactElement {
  return (
    <>
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.subtitle}>{body}</p>
      {children}
    </>
  );
}
