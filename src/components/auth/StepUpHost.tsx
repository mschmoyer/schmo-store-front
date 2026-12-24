'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { Button, Modal } from '@/components/ui';
import type { MfaDenialCode } from '@/lib/auth/mfa/policy';
import { BackupCodes } from './BackupCodes';
import { EnrollPrompt } from './EnrollPrompt';
import { GoogleButton } from './GoogleButton';
import { StepUpPrompt } from './StepUpPrompt';
import { announceSecondStepAdded, setStepUpHandler, setUpSecondStep } from './step-up';
import styles from './Auth.module.css';

/** Reopens setup after the trip to Google, which is the one step that has to leave the page. */
const RESUME_PARAM = 'two-step';

/** Over our other dialogs: a request made from inside one was asking its question behind it. */
const ABOVE_OTHER_DIALOGS = 250;

const COPY: Record<MfaDenialCode, { title: string; description: string }> = {
  MFA_REQUIRED: {
    title: 'Confirm it’s you',
    description: 'This change affects your payouts or your account’s security.',
  },
  MFA_ENROLL_REQUIRED: {
    title: 'Set up two-step verification',
    description:
      'Changes to payouts and connected accounts need a second step. It takes about a minute, and you stay on this page.',
  },
  REAUTH_REQUIRED: {
    title: 'Sign in again',
    description: 'It has been a while. Sign in with Google once more to change your security settings.',
  },
};

const CODES_COPY = {
  title: 'Save your backup codes',
  description: 'Two-step verification is on. Each code works once, if you lose your phone or passkey. We can’t show them again.',
};

interface Pending {
  code: MfaDenialCode;
  /** See `StepUpOptions.unsaved`. */
  unsaved?: string;
  /** Where it was asked. The shell outlives the page, and the question must not. */
  path: string;
  /** Setting up is what sent them to Google, so carry on with it when they return. */
  resume?: boolean;
  /** Set once a factor exists and its backup codes are on screen. */
  backupCodes?: string[];
  settle: (ok: boolean) => void;
}

/**
 * Where Google should return to: here, query included, reopening setup if that was under way.
 *
 * @param resume - Whether to reopen setup.
 * @returns A same-site path.
 */
function returnPath(resume: boolean): string {
  const url = new URL(window.location.href);
  if (resume) url.searchParams.set(RESUME_PARAM, 'setup');
  return `${url.pathname}${url.search}`;
}

/**
 * The dialog behind `fetchWithStepUp`. Mount once per shell.
 *
 * @returns The dialog, closed until a request needs it.
 */
export function StepUpHost(): React.ReactElement {
  const pathname = usePathname();
  const [pending, setPending] = React.useState<Pending | null>(null);

  React.useEffect(() => {
    setStepUpHandler(
      (code, { unsaved }) =>
        new Promise((settle) => setPending({ code, unsaved, path: pathname, settle }))
    );
    return () => setStepUpHandler(null);
  }, [pathname]);

  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(RESUME_PARAM) !== 'setup') return;
    url.searchParams.delete(RESUME_PARAM);
    window.history.replaceState(window.history.state, '', url);
    setUpSecondStep();
  }, []);

  // However a question goes away (answered, replaced, page left), its request must not wait forever.
  // Settling twice does nothing, so an answer already given stands.
  const settle = pending?.settle;
  React.useEffect(() => () => settle?.(false), [settle]);

  if (pending && pending.path !== pathname) setPending(null);

  const close = (ok: boolean): void => {
    settle?.(ok);
    setPending(null);
  };

  const enrolled = (codes: string[] | null): void => {
    announceSecondStepAdded();
    if (codes) setPending((current) => current && { ...current, backupCodes: codes });
    else close(true);
  };

  const code = pending?.code;
  const backupCodes = pending?.backupCodes;
  const copy = backupCodes ? CODES_COPY : code ? COPY[code] : undefined;

  return (
    <Modal
      opened={pending !== null}
      onClose={() => close(false)}
      // Half a setup, or codes shown only once, should not go to a stray click.
      closeOnClickOutside={code === 'MFA_REQUIRED'}
      closeOnEscape={!backupCodes}
      withCloseButton={!backupCodes}
      zIndex={ABOVE_OTHER_DIALOGS}
      size="sm"
      title={copy?.title}
      description={copy?.description}
    >
      <div className={styles.stack}>
        {pending?.unsaved ? (
          <p className={styles.waiting} role="status">
            {code === 'REAUTH_REQUIRED'
              ? `${pending.unsaved} isn’t saved, and signing in leaves this page. Have it ready to enter again when you come back.`
              : `${pending.unsaved} isn’t saved yet. We’ll save it as soon as you finish here.`}
          </p>
        ) : code === 'REAUTH_REQUIRED' ? (
          <p className={styles.note}>
            This leaves the page and brings you back. Anything here you haven’t saved will need entering again.
          </p>
        ) : null}

        {backupCodes ? (
          <>
            <BackupCodes codes={backupCodes} onSaved={() => close(true)} />
            <p className={styles.note}>Change this any time under Security, in the Account section of the menu.</p>
          </>
        ) : null}
        {code === 'MFA_REQUIRED' ? <StepUpPrompt onVerified={() => close(true)} /> : null}
        {code === 'MFA_ENROLL_REQUIRED' && !backupCodes ? (
          <EnrollPrompt
            onEnrolled={enrolled}
            onDenied={(next) => setPending((current) => current && { ...current, code: next, resume: true })}
          />
        ) : null}
        {code === 'REAUTH_REQUIRED' ? (
          <GoogleButton next={returnPath(pending?.resume === true)} label="Sign in with Google" />
        ) : null}

        {backupCodes ? null : (
          <Button variant="ghost" fullWidth onClick={() => close(false)}>
            Not now
          </Button>
        )}
      </div>
    </Modal>
  );
}
