"use client";

import { useId, useRef, useState } from "react";
import { positionSegmentPopover } from "./segment-shared";
import type { Condition, Group, SegmentOptions, SegmentRules } from "@/dashboard/segments-api";
import { Button, Field } from "./ui";
import { Icon } from "./icon";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

const matchLabels = { all: "Match all rules", any: "Match any rule", none: "Match no rules" };
const labels: Record<string, string> = {
  status: "Subscription status",
  tier: "Plan",
  source: "Signup source",
  acquisition: "Acquisition channel",
  email: "Email address",
  name: "Name",
  subscribedAt: "Joined",
  country: "Country",
  region: "Region",
  city: "City",
  tag: "Tag",
  customField: "Custom field",
  openRate: "Open rate",
  clickRate: "Click rate",
  clickToOpenRate: "Click-to-open rate",
  opens: "Emails opened",
  clicks: "clicked a link",
  delivered: "Emails delivered",
  bounces: "Bounces",
  complaints: "Complaints",
  opensLastFive: "Opened among last 5 emails",
  lastOpened: "Last opened",
  postOpened: "Opened a post",
  postClicked: "Clicked a post",
};
const operatorLabels: Record<string, string> = {
  is: "is",
  isNot: "is not",
  oneOf: "is one of",
  contains: "contains",
  doesNotContain: "does not contain",
  has: "includes",
  lacks: "excludes",
  present: "is known",
  missing: "is missing",
  eq: "equals",
  gt: "above",
  gte: "at least",
  lt: "below",
  lte: "at most",
  on: "on",
  before: "before",
  after: "after",
  withinDays: "in the last (days)",
  outsideDays: "longer ago than (days)",
};
const enumValues: Record<string, string[]> = {
  status: ["ACTIVE", "UNSUBSCRIBED", "BOUNCED", "COMPLAINED", "SUPPRESSED"],
  tier: ["FREE", "PAID"],
  source: ["WEBSITE", "IMPORT", "MANUAL", "API", "REFERRAL"],
};
const numberOps = ["gt", "gte", "eq", "lt", "lte"];
const rateFields = ["openRate", "clickRate", "clickToOpenRate"];
const countFields = ["opens", "clicks", "delivered", "bounces", "complaints", "opensLastFive"];
const textFields = ["email", "name", "acquisition", "country", "region", "city"];
const postFields = ["postOpened", "postClicked"];

function operators(field: string) {
  if (rateFields.includes(field)) return [...numberOps, "present", "missing"];
  if (countFields.includes(field)) return numberOps;
  if (field === "subscribedAt") return ["withinDays", "on", "before", "after"];
  if (field === "lastOpened") return ["outsideDays", "withinDays"];
  if (field === "country") return ["is", "oneOf", "isNot", "present", "missing"];
  if (textFields.includes(field))
    return ["is", "isNot", "contains", "doesNotContain", "present", "missing"];
  if (field === "tag" || field === "customField") return ["has", "lacks", "present", "missing"];
  return ["is", "isNot"];
}

const isWindowed = (rule: Condition) =>
  numberOps.includes(rule.operator) && rule.field !== "opensLastFive";
const numeric = (rule: Condition) =>
  numberOps.includes(rule.operator) ||
  rule.operator === "withinDays" ||
  rule.operator === "outsideDays";
const initialValue = (field: string, operator: string) =>
  operator === "oneOf" ? [] : (enumValues[field]?.[0] ?? (numeric({ field, operator }) ? 30 : ""));
const absent = (operator: string) => operator === "present" || operator === "missing";

function conditionFor(field: string): Condition {
  if (field === "clicks") return { field, operator: "gte", value: 3, windowDays: 30 };
  const operator = operators(field)[0];
  return { field, operator, value: initialValue(field, operator) };
}

export function describeSegmentRules(rules: SegmentRules) {
  const [rule] = rules.conditions;
  if (
    rules.match === "all" &&
    rules.conditions.length === 1 &&
    !rules.groups.length &&
    rule.field === "clicks" &&
    typeof rule.value === "number"
  ) {
    const comparison = operatorLabels[rule.operator];
    const period = rule.windowDays ? " in the last " + rule.windowDays + " days" : "";
    return (
      "Readers who clicked a link " +
      comparison +
      " " +
      rule.value +
      (rule.value === 1 ? " time" : " times") +
      period +
      "."
    );
  }
  const count = rules.conditions.length + rules.groups.length;
  if (!count) return null;
  if (count === 1 && rules.match === "all") {
    return rules.groups.length
      ? "Readers who match the condition group."
      : "Readers who match this rule.";
  }
  return `Readers who match ${rules.match === "all" ? "all" : rules.match === "any" ? "any" : "none"} of the rules above.`;
}

function RuleField({
  field,
  index,
  change,
}: {
  field: string;
  index: number;
  change: (rule: Condition) => void;
}) {
  return (
    <Field label="Rule">
      <select
        aria-label={"Rule " + (index + 1) + " field"}
        value={field}
        onChange={(event) => change(conditionFor(event.target.value))}
      >
        <option value="" disabled>
          Choose a rule
        </option>
        {Object.entries(labels).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </Field>
  );
}

const countryLabels: Record<string, string> = {
  US: "United States",
  CA: "Canada",
  AU: "Australia",
  IN: "India",
  GB: "United Kingdom",
};

function CountryPicker({
  countries,
  selected,
  change,
}: {
  countries: SegmentOptions["countries"];
  selected: string[];
  change: (values: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const pickerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const counts = new Map(countries.map(({ country, count }) => [country, count]));
  const entries = [...new Set([...Object.keys(countryLabels), ...counts.keys(), ...selected])];
  const clean = query.trim();
  const visible = entries.filter((country) =>
    (country + " " + (countryLabels[country] ?? "")).toLowerCase().includes(clean.toLowerCase()),
  );
  return (
    <div className={css.countryPicker}>
      <Button
        onClick={(event) => {
          trigger.current = event.currentTarget;
        }}
        popoverTarget={pickerId}
      >
        {selected.length
          ? selected.map((country) => countryLabels[country] ?? country).join(" or ")
          : "Pick countries"}
      </Button>
      <div
        id={pickerId}
        className={css.countryPopup}
        popover="auto"
        onToggle={(event) => positionSegmentPopover(event.currentTarget, trigger.current)}
      >
        <Field label="Search countries">
          <input
            type="search"
            value={query}
            maxLength={80}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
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
                {countryLabels[country] ?? country}
                {counts.has(country)
                  ? " · " + counts.get(country)?.toLocaleString() + " readers"
                  : ""}
              </span>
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
        <small>{selected.length} countries picked</small>
      </div>
    </div>
  );
}

function RuleRow({
  rule,
  options,
  onChange,
  onDuplicate,
  onRemove,
  index,
  full,
}: {
  rule: Condition;
  options?: SegmentOptions;
  onChange: (value: Condition) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  index: number;
  full: boolean;
}) {
  const { field, operator } = rule;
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
      <span>Readers who</span>
      <RuleField field={field} index={index} change={onChange} />
      <Field label="Comparison">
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
              {operatorLabels[op]}
            </option>
          ))}
        </select>
      </Field>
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
      {operator === "oneOf" ? (
        <CountryPicker
          countries={options?.countries ?? []}
          selected={Array.isArray(rule.value) ? rule.value : []}
          change={(value) => onChange({ ...rule, value })}
        />
      ) : (
        !absent(operator) && (
          <Field label={rateFields.includes(field) ? "Percent" : "Value"}>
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
                min={numeric(rule) ? (operator.endsWith("Days") ? 1 : 0) : undefined}
                max={
                  rateFields.includes(field) ? 100 : operator.endsWith("Days") ? 3650 : undefined
                }
                step={rateFields.includes(field) ? "any" : undefined}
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
      {isWindowed(rule) && (
        <>
          <span>
            {countFields.includes(field) ? "times" : "%"}
            {rule.windowDays ? " in the last" : ""}
          </span>
          <Field label="Time period">
            <select
              value={rule.windowDays ?? ""}
              onChange={(event) =>
                onChange({ ...rule, windowDays: Number(event.target.value) || undefined })
              }
            >
              <option value="">All time</option>
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={365}>365 days</option>
            </select>
          </Field>
        </>
      )}
      <div className={css.ruleActions}>
        <Button
          onClick={onDuplicate}
          disabled={full}
          title="Duplicate rule"
          aria-label="Duplicate rule"
        >
          <Icon name="copy" size={16} />
        </Button>
        <Button onClick={onRemove} title="Remove rule" aria-label="Remove rule">
          <Icon name="close" size={16} />
        </Button>
      </div>
    </div>
  );
}

const defaultRule = (): Condition => ({ field: "status", operator: "is", value: "ACTIVE" });

function Conditions({
  conditions,
  options,
  onChange,
  full,
}: {
  conditions: Condition[];
  options?: SegmentOptions;
  onChange: (value: Condition[]) => void;
  full: boolean;
}) {
  return (
    <>
      {!conditions.length && (
        <div className={css.rule}>
          <span>Readers who</span>
          <RuleField field="" index={0} change={(rule) => onChange([rule])} />
        </div>
      )}
      {conditions.map((rule, index) => (
        <RuleRow
          key={index}
          index={index}
          rule={rule}
          options={options}
          full={full}
          onChange={(next) => onChange(conditions.map((item, i) => (i === index ? next : item)))}
          onDuplicate={() =>
            onChange([
              ...conditions.slice(0, index + 1),
              { ...rule },
              ...conditions.slice(index + 1),
            ])
          }
          onRemove={() => onChange(conditions.filter((_, i) => i !== index))}
        />
      ))}
      <Button
        className={css.addRule}
        onClick={() => onChange([...conditions, defaultRule()])}
        disabled={full}
      >
        <Icon name="plus" size={16} /> Add another rule
      </Button>
    </>
  );
}

export function SegmentRuleBuilder({
  rules,
  options,
  onChange,
}: {
  rules: SegmentRules;
  options?: SegmentOptions;
  onChange: (rules: SegmentRules) => void;
}) {
  const [focusGroup, setFocusGroup] = useState<number>();
  const full =
    rules.conditions.length +
      rules.groups.reduce((count, group) => count + group.conditions.length, 0) >=
    20;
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
              setFocusGroup(rules.groups.length);
              onChange({
                ...rules,
                groups: [...rules.groups, { match: "any", conditions: [defaultRule()] }],
              });
            }}
          >
            <Icon name="plus" size={16} /> Add condition group
          </Button>
        </div>
      </details>
      <Conditions
        conditions={rules.conditions}
        onChange={(conditions) => onChange({ ...rules, conditions })}
        options={options}
        full={full}
      />
      {rules.groups.map((group, i) => (
        <fieldset key={i} className={css.group} autoFocus={focusGroup === i}>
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
            options={options}
            full={full}
            onChange={(conditions) => updateGroup(i, { ...group, conditions })}
          />
        </fieldset>
      ))}
    </div>
  );
}
