"use client";

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { positionSegmentPopover } from "./segment-shared";
import type { Condition, Group, SegmentOptions, SegmentRules } from "@/dashboard/segments-api";
import { Button, Field } from "./ui";
import { Icon } from "./icon";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

import {
  absent,
  advancedRuleChoices,
  comparisonPhrase,
  conditionFor,
  countryLabel,
  countryLabels,
  enumValues,
  initialValue,
  isWindowed,
  matchLabels,
  numeric,
  operators,
  postFields,
  ruleChoiceField,
  ruleChoices,
  rulePhrase,
  ruleProblem,
  valueLimits,
  valueSuffix,
} from "./segment-rule-language";

const windowOptions = [7, 30, 90, 365];
const countryChoices = new Intl.ListFormat("en", { type: "disjunction" });

function RuleField({
  rule,
  change,
}: {
  rule?: Condition;
  change: (rule: Condition) => void;
}) {
  const pickerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = popup.current;
    if (!panel) return;
    const place = () => positionSegmentPopover(panel, trigger.current, "start");
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, []);
  const field = rule ? ruleChoiceField(rule) : "";
  const choice = [...ruleChoices.flatMap(({ choices }) => choices), ...advancedRuleChoices]
    .find((item) => item.field === rule?.field);
  const choices = (items: typeof advancedRuleChoices) => items.map((item) => (
    <button
      key={item.field}
      type="button"
      aria-pressed={item.field === field}
      onClick={() => {
        popup.current?.hidePopover();
        trigger.current?.focus();
        if (item.field === field) return;
        const next = conditionFor(item.field);
        change(next.field === rule?.field && isWindowed(next)
          ? { ...next, windowDays: rule.windowDays }
          : next);
      }}
    >
      <Icon name={item.icon} size={16} />
      {item.label}
    </button>
  ));
  return (
    <>
      <button
        type="button"
        className={`${s.button} ${s.secondary} ${css.rulePickerTrigger}`}
        ref={trigger}
        popoverTarget={pickerId}
        aria-label={choice ? "Change rule: " + choice.label : "Choose a rule"}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || popup.current?.matches(":popover-open")) return;
          event.preventDefault();
          popup.current?.showPopover();
        }}
      >
        {choice && <Icon name={choice.icon} size={16} />}
        {rule?.field ? rulePhrase(rule) : "choose what they did"}
        <Icon name="down" size={13} />
      </button>
      <div
        ref={popup}
        id={pickerId}
        className={css.rulePopup}
        popover="auto"
        onToggle={(event) => {
          positionSegmentPopover(event.currentTarget, trigger.current, "start");
          if (event.newState === "open") {
            const target = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
            if (target) {
              target.closest("details")?.setAttribute("open", "");
              target.focus();
            } else {
              event.currentTarget.querySelector("button")?.focus();
            }
          }
        }}
      >
        <div className={css.ruleChoiceColumns}>
          {ruleChoices.map(({ title, choices: items }) => (
            <fieldset key={title} className={css.ruleChoiceGroup}>
              <legend>{title}</legend>
              {choices(items)}
            </fieldset>
          ))}
        </div>
        <details className={css.advancedRuleChoices}>
          <summary>Advanced rules</summary>
          <div className={css.ruleChoiceColumns}>{choices(advancedRuleChoices)}</div>
        </details>
      </div>
    </>
  );
}

function CountryPicker({
  countries,
  selected,
  change,
  open,
  closed,
}: {
  countries: SegmentOptions["countries"];
  selected: string[];
  change: (values: string[]) => void;
  open: boolean;
  closed: () => void;
}) {
  const [query, setQuery] = useState("");
  const pickerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) popup.current?.showPopover();
  }, [open]);
  const counts = new Map(countries.map(({ country, count }) => [country, count]));
  const entries = [...new Set([...Object.keys(countryLabels), ...counts.keys(), ...selected])];
  const clean = query.trim();
  const visible = entries.filter((country) =>
    (country + " " + countryLabel(country)).toLowerCase().includes(clean.toLowerCase()),
  );
  return (
    <div className={css.countryPicker}>
      <button
        type="button"
        className={`${s.button} ${s.secondary}`}
        ref={trigger}
        popoverTarget={pickerId}
        aria-label={selected.length ? "Change countries: " + countryChoices.format(selected.map(countryLabel)) : undefined}
      >
        <Icon name="globe" size={15} />
        {!selected.length ? "Choose countries"
          : selected.length <= 3 ? countryChoices.format(selected.map(countryLabel)) : `${selected.length} countries`}
        <Icon name="down" size={13} />
      </button>
      <div
        ref={popup}
        id={pickerId}
        className={css.countryPopup}
        popover="auto"
        onToggle={(event) => {
          positionSegmentPopover(event.currentTarget, trigger.current, "start");
          if (event.newState === "open") event.currentTarget.querySelector("input")?.focus();
          else {
            setQuery("");
            closed();
          }
        }}
      >
        <div className={s.search}>
          <Icon name="search" size={16} />
          <input
            type="search"
            aria-label="Search countries"
            placeholder="Search countries"
            value={query}
            maxLength={80}
            onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className={css.countryOptions}>
          {visible.map((country) => (
            <label key={country} className={s.checkLabel}>
              <input
                type="checkbox"
                checked={selected.includes(country)}
                disabled={selected.length >= 20 && !selected.includes(country)}
                onChange={() =>
                  change(
                    selected.includes(country)
                      ? selected.filter((value) => value !== country)
                      : [...selected, country],
                  )
                }
              />
              <span>
                {countryLabel(country)}
              </span>
              {counts.has(country) && <small>{counts.get(country)?.toLocaleString()} readers</small>}
            </label>
          ))}
        </div>
        {clean && !visible.length && (
          <Button
            disabled={selected.length >= 20}
            onClick={() => {
              change([...selected, clean]);
              setQuery("");
            }}
          >
            Add {clean}
          </Button>
        )}
        <div className={css.countryFooter}>
          <small role="status">{selected.length} {selected.length === 1 ? "country" : "countries"} picked</small>
          <Button variant="primary" onClick={() => {
            popup.current?.hidePopover();
            trigger.current?.focus();
          }}>Done</Button>
        </div>
      </div>
    </div>
  );
}

function RuleRow({
  rule,
  lead,
  options,
  onChange,
  onDuplicate,
  onRemove,
  full,
  placeholder,
}: {
  rule: Condition;
  /** The words before the rule: “Readers who”, or “and” after another rule. */
  lead: string;
  options?: SegmentOptions;
  onChange: (value: Condition) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  full: boolean;
  placeholder: boolean;
}) {
  const { field, operator } = rule;
  const [openCountries, setOpenCountries] = useState(false);
  const problemId = useId();
  const problem = ruleProblem(rule);
  const limits = valueLimits(rule);
  const reference = options?.fields.find((item) => item.id === rule.reference);
  const values =
    enumValues[field]?.map((value) => ({
      value,
      label: value === "API" ? value : value[0] + value.slice(1).toLowerCase(),
    })) ??
    (postFields.includes(field)
      ? (options?.posts.map(({ id, title }) => ({ value: id, label: title || "Untitled post" })) ??
        [])
      : undefined) ??
    (field === "customField"
      ? (reference?.options.map(({ id, label, archived }) => ({
          value: id,
          label: label + (archived ? " (archived)" : ""),
        })) ?? [])
      : undefined);

  return (
    <div className={css.rule}>
      <span>{lead}</span>
      <RuleField rule={rule} change={(next) => {
        setOpenCountries(next.field === "country");
        onChange(next);
      }} />
      {field === "customField" && (
        <Field label="Custom field">
          <select
            value={rule.reference ?? ""}
            required
            onChange={(event) =>
              onChange({
                ...rule,
                reference: event.target.value,
                ...(absent(operator) ? {} : { value: "" }),
              })
            }
          >
            <option value="">Choose a field</option>
            {options?.fields.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      )}
      {field && <Field label="Comparison">
        <select
          value={operator}
          onChange={(event) => {
            const op = event.target.value;
            onChange({
              field,
              operator: op,
              ...(rule.reference ? { reference: rule.reference } : {}),
              ...(absent(op)
                ? {}
                : {
                    value:
                      absent(operator) ||
                      numeric(rule) !== numeric({ field, operator: op }) ||
                      operator === "oneOf" ||
                      op === "oneOf"
                        ? initialValue(field, op)
                        : rule.value,
                  }),
              ...(isWindowed({ field, operator: op }) && rule.windowDays
                ? { windowDays: rule.windowDays }
                : {}),
            });
          }}
        >
          {operators(field).map((op) => (
            <option key={op} value={op}>
              {comparisonPhrase(field, op)}
            </option>
          ))}
        </select>
      </Field>}
      {operator === "oneOf" ? (
        <CountryPicker
          countries={options?.countries ?? []}
          selected={Array.isArray(rule.value) ? rule.value : []}
          open={openCountries}
          closed={() => setOpenCountries(false)}
          change={(value) => onChange({ ...rule, value })}
        />
      ) : (
        !!field && !absent(operator) && (
          <Field label={limits && !limits.whole ? "Percent" : "Value"}>
            {values ? (
              <select
                value={rule.value ?? ""}
                required
                onChange={(event) => onChange({ ...rule, value: event.target.value })}
              >
                <option value="">Choose a value</option>
                {values.map(({ value, label }) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={numeric(rule) ? "number" : field === "subscribedAt" ? "date" : "text"}
                min={limits?.min}
                max={limits?.max}
                step={limits && !limits.whole ? "any" : undefined}
                aria-invalid={!!problem}
                aria-describedby={problem ? problemId : undefined}
                placeholder={field === "country" ? "US or Canada" : undefined}
                value={rule.value ?? ""}
                required
                onChange={(event) =>
                  onChange({
                    ...rule,
                    value:
                      numeric(rule) && event.target.value
                        ? Number(event.target.value)
                        : event.target.value,
                  })
                }
              />
            )}
          </Field>
        )
      )}
      {!!field && valueSuffix(rule) && <span>{valueSuffix(rule)}</span>}
      {isWindowed(rule) && (
        <>
          {rule.windowDays && <span>in the last</span>}
          <Field label="Time period">
            <select
              value={rule.windowDays ?? ""}
              onChange={(event) =>
                onChange({ ...rule, windowDays: Number(event.target.value) || undefined })
              }
            >
              <option value="">All time</option>
              {windowOptions.map((days) => <option key={days} value={days}>{days} days</option>)}
              {rule.windowDays && !windowOptions.includes(rule.windowDays) && (
                <option value={rule.windowDays}>{rule.windowDays} days</option>
              )}
            </select>
          </Field>
        </>
      )}
      {!placeholder && <div className={css.ruleActions}>
        <Button
          onClick={onDuplicate}
          disabled={full || !field}
          title="Duplicate rule"
          aria-label="Duplicate rule"
        >
          <Icon name="copy" size={16} />
        </Button>
        <Button onClick={onRemove} title="Remove rule" aria-label="Remove rule">
          <Icon name="close" size={16} />
        </Button>
      </div>}
      {problem && <p id={problemId} className={css.ruleProblem} role="alert">{problem}</p>}
    </div>
  );
}

const blankRule = (): Condition => ({ field: "", operator: "" });

const joinWord = (match: SegmentRules["match"]) => match === "all" ? "and" : "or";

function Conditions({
  conditions,
  options,
  onChange,
  full,
  match,
  empty = true,
}: {
  conditions: Condition[];
  options?: SegmentOptions;
  onChange: (value: Condition[]) => void;
  full: boolean;
  match: SegmentRules["match"];
  empty?: boolean;
}) {
  const placeholder = !conditions.length && empty;
  const displayed = placeholder ? [blankRule()] : conditions;
  return (
    <>
      {displayed.map((rule, index) => (
        <RuleRow
          key={index}
          rule={rule}
          lead={index > 0 ? joinWord(match) : "Readers who"}
          options={options}
          full={full}
          placeholder={placeholder}
          onChange={(next) => onChange(displayed.map((item, i) => (i === index ? next : item)))}
          onDuplicate={() => onChange([
            ...conditions.slice(0, index + 1),
            { ...rule },
            ...conditions.slice(index + 1),
          ])}
          onRemove={() => onChange(conditions.filter((_, i) => i !== index))}
        />
      ))}
      <Button
        className={css.addRule}
        onClick={() => onChange([...conditions, blankRule()])}
        disabled={full || placeholder || conditions.some(({ field }) => !field)}
      >
        <Icon name="plus" size={16} /> {conditions.length || placeholder ? "Add another rule" : "Add a rule"}
      </Button>
    </>
  );
}

export function SegmentRuleBuilder({
  heading,
  notice,
  rules,
  options,
  onChange,
}: {
  /** Shares its line with the match switch when there is room. */
  heading: ReactNode;
  notice?: ReactNode;
  rules: SegmentRules;
  options?: SegmentOptions;
  onChange: (rules: SegmentRules) => void;
}) {
  const full =
    rules.conditions.length +
      rules.groups.reduce((count, group) => count + group.conditions.length, 0) >=
    20;
  const conditionCount = rules.conditions.length + rules.groups.length;
  const matchId = useId();
  function updateGroup(index: number, group: Group) {
    onChange({ ...rules, groups: rules.groups.map((item, i) => (i === index ? group : item)) });
  }
  return (
    <div className={css.builder}>
      <details className={css.matchLogic}>
        <summary>Rule options</summary>
        <div className={css.matchLogicControls}>
          <Field label="Match">
            <select
              value={rules.match}
              onChange={(event) =>
                onChange({ ...rules, match: event.target.value as SegmentRules["match"] })
              }
            >
              {Object.entries(matchLabels).map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Button
            disabled={full || rules.groups.length >= 10}
            onClick={(event) => {
              event.currentTarget.closest("details")?.removeAttribute("open");
              onChange({
                ...rules,
                groups: [...rules.groups, { match: "any", conditions: [blankRule()] }],
              });
            }}
          >
            <Icon name="plus" size={16} /> Add condition group
          </Button>
        </div>
      </details>
      <div className={css.rulesTop}>
        {heading}
        {(conditionCount >= 2 || rules.match === "none") && (
          <fieldset className={css.matchSwitch}>
            <legend className={css.srOnly}>Combine rules</legend>
            {(rules.match === "none" ? ["all", "any", "none"] as const : ["all", "any"] as const).map((mode) => (
              <label key={mode}>
                <input
                  type="radio"
                  name={matchId}
                  checked={rules.match === mode}
                  onChange={() => onChange({ ...rules, match: mode })}
                />
                <span>{matchLabels[mode]}</span>
              </label>
            ))}
          </fieldset>
        )}
      </div>
      {notice}
      <Conditions
        conditions={rules.conditions}
        match={rules.match}
        empty={!rules.groups.length}
        onChange={(conditions) => onChange({ ...rules, conditions })}
        options={options}
        full={full}
      />
      {rules.groups.map((group, i) => (
        <Fragment key={i}>
        {(rules.conditions.length > 0 || i > 0) && <span className={css.ruleJoin}>{joinWord(rules.match)}</span>}
        <fieldset className={css.group}>
          <legend>Condition group</legend>
          <div className={s.actions}>
            <Field label="Match within group">
              <select
                value={group.match}
                onChange={(event) =>
                  updateGroup(i, { ...group, match: event.target.value as Group["match"] })
                }
              >
                <option value="all">Match all rules</option>
                <option value="any">Match any rule</option>
              </select>
            </Field>
            <Button
              onClick={() =>
                onChange({ ...rules, groups: rules.groups.filter((_, index) => index !== i) })
              }
            >
              Remove group
            </Button>
          </div>
          <Conditions
            conditions={group.conditions}
            match={group.match}
            options={options}
            full={full}
            onChange={(conditions) => updateGroup(i, { ...group, conditions })}
          />
        </fieldset>
        </Fragment>
      ))}
    </div>
  );
}
