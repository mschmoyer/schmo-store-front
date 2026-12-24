'use client';

import * as React from 'react';
import styles from './Wizard.module.css';

export interface PanelProps {
  title: string;
  /** Where the title sits in the page's outline, which also sets its size: 1 for a step, 3 for a settings card. @default 1 */
  level?: 1 | 3;
  /** A small line above the title. */
  eyebrow?: React.ReactNode;
  /** One sentence under the title. */
  helper?: React.ReactNode;
  /** Errors and results. Rendered above the fields. */
  banner?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  /**
   * Submitting the form (Enter in any field) runs this. Every panel is a real
   * `<form>` so Enter advances without anyone having to wire a keydown handler.
   */
  onSubmit?: () => void;
}

/**
 * The wizard's card: title, helper text, banner, fields, footer. {@link StepPanel} is one with a step
 * number; settings screens use it directly, so that connecting something looks the same in both.
 *
 * @param props - {@link PanelProps}
 * @returns The card
 */
export default function Panel({
  title,
  level = 1,
  eyebrow,
  helper,
  banner,
  children,
  footer,
  onSubmit,
}: PanelProps): React.ReactElement {
  const titleId = React.useId();
  const Title = `h${level}` as const;

  return (
    <form
      className={styles.card}
      aria-labelledby={titleId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      {/*
        Implicit form submission needs a submit button to exist. Every visible
        control here is `type="button"` (the primary carries an onClick so it
        also works when focus is elsewhere), so without this Enter in a field
        would do nothing on any multi-input step. Off-screen rather than
        `display: none`, and out of the tab order.
      */}
      <button type="submit" className={styles.hiddenSubmit} tabIndex={-1} aria-hidden="true" />

      {eyebrow ? <span className={styles.stepEyebrow}>{eyebrow}</span> : null}
      <Title id={titleId} className={styles.stepTitle} data-level={level}>
        {title}
      </Title>
      {helper ? <p className={styles.stepHelper}>{helper}</p> : null}

      {banner}

      <div className={styles.stepContent}>{children}</div>

      {footer}
    </form>
  );
}
