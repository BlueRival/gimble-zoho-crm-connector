// How Zoho CRM fields become field definitions, written from:
// https://www.zoho.com/crm/developer/docs/api/v8/field-meta.html (data_type, pick_list_values, operation_type)
import type { FieldType, ObjectType } from '@gimble/core';
import { ConnectorField } from '@gimble/core/connector';
import type { Field } from '../vendor/field.js';

/** The fields of one module that back unified fields, by API name. */
export type UnifiedFields = Readonly<Record<string, string>>;

const types = new Map<string, FieldType>([
  ['text', 'text'],
  ['textarea', 'textarea'],
  ['integer', 'number'],
  ['bigint', 'number'],
  ['decimal', 'number'],
  ['double', 'number'],
  ['percent', 'percent'],
  ['currency', 'money'],
  ['boolean', 'boolean'],
  ['date', 'date'],
  ['datetime', 'datetime'],
  ['picklist', 'enum'],
  ['multiselectpicklist', 'multi_enum'],
  ['email', 'email'],
  ['phone', 'phone'],
  ['website', 'url'],
  ['lookup', 'reference'],
  ['ownerlookup', 'user'],
  ['userlookup', 'user'],
]);
const lengthTypes: ReadonlySet<FieldType> = new Set(['text', 'textarea', 'email', 'phone', 'url']);
/** The vendor's types that hold whole numbers only. */
const wholeTypes: ReadonlySet<string> = new Set(['integer', 'bigint']);
const decimalTypes: ReadonlySet<FieldType> = new Set(['number', 'percent', 'money']);
/** The modules that are unified objects. */
const targets = new Map<string, ObjectType>([
  ['Accounts', 'organization'],
  ['Contacts', 'contact'],
  ['Leads', 'lead'],
  ['Deals', 'deal'],
]);

/**
 * Fields a query refuses, or answers with something other than their type says: Record_Status__s with a code, and
 * Reminder with a time, in place of an option. Nothing in their metadata says so. Seen in an account.
 */
const notQueried: ReadonlySet<string> = new Set(['CTI_Entry', 'Participants', 'Record_Status__s', 'Reminder']);

/** Whether a query can read the field. One field it cannot read makes the whole query fail. */
const canQuery = ({ api_name: name, virtual_field: virtual, visible }: Field) =>
  virtual !== true && visible !== false && !notQueried.has(name);

function scaleOf({ data_type: dataType, decimal_place: decimals }: Field, type: FieldType) {
  if (!decimalTypes.has(type)) return {};
  if (wholeTypes.has(dataType)) return { decimals: 0 };
  return typeof decimals === 'number' && decimals >= 0 ? { decimals } : {};
}

function limitsOf(field: Field, type: FieldType) {
  const { length } = field;
  const limited = lengthTypes.has(type) && typeof length === 'number' && length > 0;
  return { ...(limited ? { maxLength: length } : {}), ...scaleOf(field, type) };
}

/** What the vendor lists for no choice. A record that holds it reads as empty, so it is no option. */
const noChoice = '-None-';

const optionsOf = (values: NonNullable<Field['pick_list_values']>) =>
  values
    .filter(({ actual_value: key }) => key !== noChoice)
    .map(({ actual_value: key, display_value: label, type }, order) => ({
      key,
      label,
      active: type !== 'unused',
      order,
    }));

function targetOf(lookup: Field['lookup']) {
  const target = targets.get(lookup?.module?.api_name ?? '');
  return target === undefined ? {} : { referenceTo: [target] };
}

function choicesOf({ pick_list_values: values, lookup }: Field, type: FieldType) {
  if (type === 'enum' || type === 'multi_enum') return { options: optionsOf(values ?? []) };
  return type === 'reference' ? targetOf(lookup) : {};
}

const canWrite = ({ read_only: readOnly, operation_type: operations }: Field) =>
  readOnly !== true && !(operations?.api_create === false && operations.api_update === false);

/** The field definition of one Zoho CRM field. */
export function definitionOf(objectType: ObjectType, field: Field, unified: UnifiedFields): ConnectorField {
  const type = (canQuery(field) ? types.get(field.data_type) : undefined) ?? 'unsupported';
  const unifiedField = unified[field.api_name];
  return ConnectorField.parse({
    objectType,
    key: field.api_name,
    label: field.field_label,
    type,
    custom: field.custom_field === true,
    required: field.system_mandatory === true,
    readOnly: !canWrite(field),
    ...limitsOf(field, type),
    ...choicesOf(field, type),
    ...(field.textarea?.type === 'rich_text' ? { html: true } : {}),
    ...(unifiedField === undefined ? {} : { unifiedField }),
  });
}
