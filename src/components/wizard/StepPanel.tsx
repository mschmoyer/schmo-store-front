'use client';

import * as React from 'react';
import { TOTAL_STEPS, type StepDefinition } from '@/components/onboarding/lib/steps';
import Panel, { type PanelProps } from './Panel';

export interface StepPanelProps extends Pick<PanelProps, 'banner' | 'footer' | 'onSubmit'> {
  step: StepDefinition;
  children: React.ReactNode;
}

/**
 * One step's card: eyebrow, title, helper text, fields, footer.
 *
 * @param props - {@link StepPanelProps}
 * @returns The step card
 */
export default function StepPanel({ step, ...rest }: StepPanelProps): React.ReactElement {
  return (
    <Panel
      title={step.title}
      helper={step.helper}
      eyebrow={step.number !== null ? `Step ${step.number} of ${TOTAL_STEPS}` : undefined}
      {...rest}
    />
  );
}
