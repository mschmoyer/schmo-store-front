/**
 * The folded style groups of a section's form, and how their changes read before publishing.
 */

import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { createSection, type Section, type SettingGroup } from '@/lib/storefront-theme';

import { SectionSettingsPanel } from '../rail/SectionSettingsPanel';
import { diffDocs } from '../state/diff';
import { customizerReducer, initialState } from '../state/reducer';

/** The panel over the real reducer, so undo can be checked too. */
function setup(section: Section, isHome = false) {
  const store = { state: initialState({ theme: {}, sections: [section] }) };
  function Harness(): React.ReactElement {
    const [state, dispatch] = React.useReducer(customizerReducer, store.state);
    const [open, setOpen] = React.useState<ReadonlySet<SettingGroup>>(new Set());
    React.useEffect(() => {
      store.state = state;
    });
    return (
      <SectionSettingsPanel
        section={state.present.sections[0]}
        isHome={isHome}
        openGroups={open}
        onToggleGroup={(group) =>
          setOpen((current) => new Set(current.has(group) ? [] : [...current, group]))
        }
        onChange={(field, value, mergeKey) =>
          dispatch({ type: 'sections/setting', id: section.id, field, value, mergeKey, at: Date.now() })
        }
        onToggle={() => undefined}
        onDuplicate={() => undefined}
        onRemove={() => undefined}
        canDuplicate
      />
    );
  }
  render(<Harness />);
  return store;
}

const changed = createSection('faq', '1', {
  tone: 'brand',
  titleSize: 'large',
  // No effect while there is no image behind the section.
  bandVeil: 20,
});

describe('style groups', () => {
  it('start folded, below the content', () => {
    setup(createSection('faq', '1'));
    expect(screen.getByLabelText('Heading')).toBeInTheDocument();
    expect(screen.queryByLabelText('Section color')).toBeNull();
    const style = screen.getByRole('button', { name: 'Style' });
    expect(style).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(style);
    expect(style).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Section color')).toBeInTheDocument();
  });

  it('put the label and intro beside the heading', () => {
    setup(createSection('faq', '1'));
    const fields = screen.getAllByRole('textbox').map((box) => box.id.split('-').pop());
    expect(fields.slice(0, 3)).toEqual(['kicker', 'heading', 'intro']);
  });

  it('say how much changed while folded, counting only what has an effect', () => {
    setup(changed);
    expect(screen.getByText('2 changed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset Image behind' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset Devices' })).toBeNull();
  });

  it('reset one group in one undo step', () => {
    const store = setup(changed);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Style' }));
    expect(store.state.present.sections[0].settings).toMatchObject({
      tone: 'default',
      titleSize: 'default',
      bandVeil: 20,
    });
    expect(customizerReducer(store.state, { type: 'undo' }).present.sections[0]).toEqual(changed);
  });
});

describe('what shoppers are not shown', () => {
  it('says so while a home page section still has prompts, and stops once they are answered', () => {
    setup(createSection('rich-text', '1'), true);
    expect(screen.getByText(/Shoppers do not see this section yet/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Body'), { target: { value: 'We mend lamps.' } });
    expect(screen.queryByText(/Shoppers do not see/)).toBeNull();
  });

  it('says when only parts are missing', () => {
    setup(createSection('hero', '1'), true);
    expect(screen.getByText(/the parts still in \[brackets\]/)).toBeInTheDocument();
  });

  it('says nothing on a custom page, where shoppers do see them', () => {
    setup(createSection('rich-text', '1'));
    expect(screen.queryByText(/Shoppers do not see/)).toBeNull();
  });

  it('explains a sample review on any page', () => {
    const sample = { quote: 'The only shop I trust for hard-to-find parts.', author: 'Marcus T.', rating: 5 };
    setup(createSection('testimonials', '1', { items: [sample] }));
    expect(screen.getByText(/We made these reviews up.*The only shop I trust/)).toBeInTheDocument();
  });

  it('names the samples we no longer ship, on any page', () => {
    const old = {
      question: 'What if it arrives faulty?',
      answer: 'Tell us within two years and we replace it. You do not pay return postage.',
    };
    setup(createSection('faq', '1', { items: [old, { question: 'Do you repair?', answer: 'Yes.' }] }));
    expect(screen.getByText(/We wrote these samples.*“Tell us within two years/)).toBeInTheDocument();
    expect(screen.queryByText(/in \[brackets\]/)).toBeNull();
  });
});

describe('the publish summary for a section', () => {
  const plain = createSection('faq', '1');
  const lines = (settings: Record<string, unknown>) =>
    diffDocs(
      { theme: {}, sections: [plain] },
      { theme: {}, sections: [{ ...plain, settings: { ...plain.settings, ...settings } }] },
    ).map((entry) => entry.label);

  it('tells words apart from looks', () => {
    expect(lines({ heading: 'New' })).toEqual(['Edited "FAQ"']);
    expect(lines({ tone: 'one', spaceTop: 'large' })).toEqual([
      'Restyled "FAQ": section color, space above',
    ]);
    expect(lines({ heading: 'New', cardStyle: 'paper' })).toEqual([
      'Edited "FAQ"',
      'Restyled the cards in "FAQ": card style',
    ]);
  });

  it('says where the section now shows', () => {
    expect(lines({ hideOn: 'desktop' })).toEqual(['"FAQ" now shows on phones only']);
  });

  it('does not list a long restyle in full', () => {
    expect(
      lines({ tone: 'one', bandWidth: 'wide', titleSize: 'large', spaceTop: 'none', edge: 'wave' })[0],
    ).toMatch(/and 2 more$/);
  });

  it('is quiet about a setting stored for the first time at its default', () => {
    const { cardStyle, ...rest } = plain.settings;
    expect(cardStyle).toBe('theme');
    const older = { ...plain, settings: rest };
    const label = diffDocs(
      { theme: {}, sections: [older] },
      { theme: {}, sections: [{ ...plain, settings: { ...plain.settings, heading: 'New' } }] },
    ).map((entry) => entry.label);
    expect(label).toEqual(['Edited "FAQ"']);
  });
});
