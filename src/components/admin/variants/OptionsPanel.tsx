'use client';

/**
 * The options themselves: their names, values, order and swatches.
 *
 * Reordering uses buttons rather than dragging, so it works from a keyboard with nothing extra to
 * learn. A new option is added with its values in one step, because an option with none would leave
 * every variant without a choice.
 */

import React, { useState } from 'react';
import { ActionIcon, Button, ColorInput, Group, Paper, Stack, Text, TextInput } from '@mantine/core';
import {
  IconArrowDown,
  IconArrowUp,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';

import { MAX_OPTIONS } from '@/lib/catalog/variants';

import { parseValues, type DraftOption, type EditorAction } from './editorState';
import { useIsPhone } from './useIsPhone';
import styles from './variants.module.css';

/** Values shown per option before asking to show the rest. */
const SHOWN_VALUES = 50;

/** Props for {@link OptionsPanel}. */
export interface OptionsPanelProps {
  options: readonly DraftOption[];
  dispatch: (action: EditorAction) => void;
}

/**
 * One option and its values.
 *
 * @param props - The option, its place, how many there are and the dispatcher.
 * @returns The card.
 */
function OptionCard({
  option,
  at,
  count,
  dispatch,
}: {
  option: DraftOption;
  at: number;
  count: number;
  dispatch: (action: EditorAction) => void;
}): React.ReactElement {
  const [adding, setAdding] = useState('');
  const [all, setAll] = useState(false);
  const label = option.name || `Option ${at + 1}`;
  // The eyedropper crowds the name out of the box on a phone, where few browsers have one anyway.
  const phone = useIsPhone();
  const values = all ? option.values : option.values.slice(0, SHOWN_VALUES);

  // Cleared once the values are in, so that refused text stays to be corrected.
  const [seenValues, setSeenValues] = useState(option.values.length);
  if (seenValues !== option.values.length) {
    setSeenValues(option.values.length);
    if (option.values.length > seenValues) setAdding('');
  }

  const add = (): void => {
    if (parseValues(adding).length === 0) return;
    dispatch({ type: 'addValues', option: option.key, values: parseValues(adding) });
  };

  return (
    <Paper withBorder p="sm" role="group" aria-label={label} className={styles.option}>
      <Stack gap="xs">
        <Group align="flex-end" gap="xs">
          <TextInput
            className={styles.optionName}
            label={`Option ${at + 1} name`}
            value={option.name}
            maxLength={60}
            onChange={(event) =>
              dispatch({ type: 'renameOption', option: option.key, name: event.currentTarget.value })
            }
          />
          <ActionIcon
            variant="subtle"
            aria-label={`Move ${label} earlier`}
            disabled={at === 0}
            onClick={() => dispatch({ type: 'moveOption', option: option.key, by: -1 })}
          >
            <IconArrowUp size={16} />
          </ActionIcon>
          <ActionIcon
            variant="subtle"
            aria-label={`Move ${label} later`}
            disabled={at === count - 1}
            onClick={() => dispatch({ type: 'moveOption', option: option.key, by: 1 })}
          >
            <IconArrowDown size={16} />
          </ActionIcon>
          <Button
            variant="subtle"
            color="red"
            size="xs"
            leftSection={<IconTrash size={14} />}
            aria-label={`Remove option ${label}`}
            onClick={() => dispatch({ type: 'removeOption', option: option.key })}
          >
            Remove option
          </Button>
        </Group>

        <ul className={styles.values}>
          {values.map((value, index) => (
            <li key={value.key} className={styles.value}>
              <TextInput
                size="xs"
                className={styles.valueName}
                aria-label={`${label} value ${index + 1}`}
                value={value.value}
                maxLength={120}
                onChange={(event) =>
                  dispatch({
                    type: 'renameValue',
                    option: option.key,
                    value: value.key,
                    text: event.currentTarget.value,
                  })
                }
              />
              <ColorInput
                size="xs"
                className={styles.swatch}
                aria-label={`Swatch color for ${value.value}`}
                placeholder="No swatch"
                withEyeDropper={!phone}
                format="hex"
                value={value.swatch ?? ''}
                onChange={(swatch) =>
                  dispatch({
                    type: 'setSwatch',
                    option: option.key,
                    value: value.key,
                    swatch: swatch || null,
                  })
                }
              />
              <ActionIcon
                variant="subtle"
                size="sm"
                aria-label={`Move ${value.value} earlier`}
                disabled={index === 0}
                onClick={() =>
                  dispatch({ type: 'moveValue', option: option.key, value: value.key, by: -1 })
                }
              >
                <IconArrowUp size={14} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                size="sm"
                aria-label={`Move ${value.value} later`}
                disabled={index === option.values.length - 1}
                onClick={() =>
                  dispatch({ type: 'moveValue', option: option.key, value: value.key, by: 1 })
                }
              >
                <IconArrowDown size={14} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                color="red"
                size="sm"
                aria-label={`Remove ${label} value ${value.value}`}
                disabled={option.values.length === 1}
                onClick={() =>
                  dispatch({ type: 'removeValue', option: option.key, value: value.key })
                }
              >
                <IconTrash size={14} />
              </ActionIcon>
            </li>
          ))}
        </ul>
        {option.values.length > SHOWN_VALUES && (
          <Button variant="subtle" size="xs" onClick={() => setAll((shown) => !shown)}>
            {all ? 'Show fewer values' : `Show all ${option.values.length} values`}
          </Button>
        )}

        <Group align="flex-end" gap="xs">
          <TextInput
            size="xs"
            className={styles.addName}
            label={`Add ${label} values`}
            placeholder="Separate several with commas"
            value={adding}
            onChange={(event) => setAdding(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') add();
            }}
          />
          <Button size="xs" variant="light" aria-label={`Add to ${label}`} onClick={add}>
            Add
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

/**
 * Every option, and the form for a new one.
 *
 * @param props - {@link OptionsPanelProps}
 * @returns The panel.
 */
export function OptionsPanel({ options, dispatch }: OptionsPanelProps): React.ReactElement {
  const [name, setName] = useState('');
  const [values, setValues] = useState('');

  // Cleared once the option is in, so that refused text stays to be corrected.
  const [seenOptions, setSeenOptions] = useState(options.length);
  if (seenOptions !== options.length) {
    setSeenOptions(options.length);
    if (options.length > seenOptions) {
      setName('');
      setValues('');
    }
  }

  const add = (): void => dispatch({ type: 'addOption', name, values: parseValues(values) });

  return (
    <Stack gap="sm" className={styles.options}>
      {options.map((option, at) => (
        <OptionCard
          key={option.key}
          option={option}
          at={at}
          count={options.length}
          dispatch={dispatch}
        />
      ))}
      {options.length < MAX_OPTIONS ? (
        <Group align="flex-end" gap="xs" className={styles.newOption}>
          <TextInput
            label="New option name"
            placeholder="Size"
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <TextInput
            label="New option values"
            placeholder="S, M, L"
            value={values}
            onChange={(event) => setValues(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') add();
            }}
          />
          <Button variant="light" leftSection={<IconPlus size={16} />} onClick={add}>
            Add option
          </Button>
        </Group>
      ) : (
        <Text size="sm" c="dimmed">
          A product can have at most {MAX_OPTIONS} options.
        </Text>
      )}
    </Stack>
  );
}
