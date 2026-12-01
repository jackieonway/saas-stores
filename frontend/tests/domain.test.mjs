import test from 'node:test'
import assert from 'node:assert/strict'
import { can, canMemberLookup, canOrganizationLookup, canRoute, routeView, identityKey, validContext,
  validUUID, validBusinessDate, validAmount, normalizeAmount, shanghaiToday } from '../src/domain.ts'
import { context, grantContext, operations, baseRow, id, user, tenant, organization, child, outside, staff } from './domain.fixture.mjs'

test('typed UUID boundaries reject nil, legacy versions and non-RFC variants', () => {
  for (const invalid of ['00000000-0000-0000-0000-000000000000',
    '0199fe00-0000-4000-8000-000000000001', // explicit legacy UUIDv4 negative
    '0199fe00-0000-7000-0000-000000000001', '0199fe00-0000-7000-c000-000000000001',
    '0199fe00-0000-7000-f000-000000000001']) {
    assert.equal(validUUID(invalid), false)
    for (const kind of ['user', 'tenant', 'organization']) assert.equal(validContext(context({ [kind]: { id: invalid } })), false)
    assert.equal(validContext(context({ organizationScopeIds: [organization, invalid] })), false)
  }
  assert.equal(validUUID(id(1).toUpperCase()), true)
})

test('SDK 3 contexts remain valid and prior SDK contexts are rejected', () => {
  assert.equal(validContext(context()), true)
  assert.equal(validContext({ ...context(), sdkVersion: '1.0.0' }), false)
  assert.equal(validContext({ ...context(), sdkVersion: '2.0.0' }), false)
})

test('all seven active operation pairs require their own permission', () => {
  for (const operation of operations) {
    const props = grantContext(operation)
    assert.equal(can(props, operation, baseRow), true)
    assert.equal(can({ ...props, permissions: [] }, operation), false)
    for (const other of operations.filter(item => item.resource !== operation.resource || item.action !== operation.action)) assert.equal(can(props, other), false)
  }
  for (const bad of [{ resource: 'store', action: 'delete' }, { resource: 'store-staff', action: 'update' }]) assert.equal(can(context(), bad), false)
})

test('organization ceiling and tenant constrain rows', () => {
  const operation = { resource: 'store', action: 'read' }, props = context()
  assert.equal(can(props, operation, { ...baseRow, organizationId: child }), true)
  assert.equal(can(props, operation, { ...baseRow, organizationId: outside }), false)
  assert.equal(can(props, operation, { ...baseRow, tenantId: outside }), false)
  assert.equal(can({ ...props, organizationScopeIds: undefined }, operation, { ...baseRow, organizationId: child }), false)
  assert.equal(can({ ...props, organizationScopeIds: null }, operation, { ...baseRow, organizationId: outside }), true)
})

test('records with different owners remain subject to tenant and organization boundaries', () => {
  for (const operation of [{ resource: 'store', action: 'update' }, { resource: 'store-daily-report', action: 'read' }]) {
    const props = context()
    assert.equal(can(props, operation, { ...baseRow, ownerUserId: outside }), true)
    assert.equal(can(props, operation, { ...baseRow, organizationId: outside }), false)
  }
})

test('business-contact member lookup requires its purpose and organization ceiling', () => {
  for (const purpose of [{ resource: 'store', action: 'create' }, { resource: 'store', action: 'update' }]) {
    const props = context()
    assert.equal(canMemberLookup(props, purpose, organization), true)
    assert.equal(canMemberLookup(props, purpose, child), true)
    assert.equal(canMemberLookup(props, purpose, outside), false)
    assert.equal(canMemberLookup({ ...props, permissions: [] }, purpose, organization), false)
  }
  assert.equal(canMemberLookup(context(), { resource: 'store', action: 'read' }, organization), false)
})

test('frozen MENU routes authorize independently; BUTTON, missing MENU and unknown paths cannot stand in', () => {
  const props = context()
  const paths = [
    ['/micro/stores', 'stores'], ['/micro/stores/store-create', 'store-create'],
    ['/micro/stores/stores/' + id(10), 'store-detail'], ['/micro/stores/staff', 'staff'],
    ['/micro/stores/reports', 'reports'],
    ['/micro/stores/daily-report-create', 'report-create'], ['/micro/stores/daily-reports/' + id(12), 'report-detail'],
  ]
  for (const [path, kind] of paths) {
    assert.equal(routeView(path).kind, kind)
    assert.equal(canRoute(props, path), true)
    assert.equal(canRoute({ ...props, menus: [] }, path), false)
    assert.equal(canRoute({ ...props, menus: props.menus.map(menu => ({ ...menu, type: 'BUTTON' })) }, path), false)
  }
  assert.equal(canRoute({ ...props, permissions: [] }, '/micro/stores'), true)
  assert.equal(can({ ...props, permissions: [] }, { resource: 'store', action: 'read' }), false)
  assert.equal(canRoute({ ...props, permissions: [] }, '/micro/stores/store-create'), false)
  assert.equal(canRoute({ ...props, menus: [{ ...props.menus[0], type: 'DIR', children: [props.menus[2]] }] }, '/micro/stores/store-create'), true)
  for (const path of ['/elsewhere', '/micro/stores/missing', '/micro/stores/stores/store-create', '/micro/stores/stores/:id', '/micro/stores/daily-report-create/extra', '/micro/stores/daily-reports/summary']) {
    assert.deepEqual(routeView(path), { kind: 'not-found' }); assert.equal(canRoute(props, path), false)
  }
})

test('retired staff deep links show static platform guidance without requiring obsolete write permissions', () => {
  for (const path of ['/micro/stores/staff-assign', '/micro/stores/staff-unassign']) {
    assert.equal(routeView(path).kind, 'platform-membership')
    assert.equal(canRoute(context({ permissions: [], menus: [] }), path), true)
    assert.equal(canRoute(null, path), false)
  }
})

test('STORE directory follows organization ceiling', () => {
  const purpose = { resource: 'store', action: 'create' }, props = context()
  assert.equal(canOrganizationLookup(props, purpose, organization), true)
  assert.equal(canOrganizationLookup(props, purpose, child), true)
  assert.equal(canOrganizationLookup(props, purpose, outside), false)
})

test('dates are real civil dates and today changes at Shanghai midnight without local timezone assumptions', () => {
  for (const date of ['0001-01-01', '9999-12-31', '2024-02-29', '2000-02-29']) assert.equal(validBusinessDate(date), true)
  for (const date of ['0000-01-01', '2026-02-29', '1900-02-29', '2026-2-01', '2026-04-31', '2026-00-01', '2026-10-18T00:00:00+08:00', null]) assert.equal(validBusinessDate(date), false)
  assert.equal(shanghaiToday(Date.parse('2026-10-18T15:59:59.999Z')), '2026-10-18')
  assert.equal(shanghaiToday(Date.parse('2026-10-18T16:00:00.000Z')), '2026-10-19')
})

test('amounts retain exact cents above Number precision and never round or coerce', () => {
  for (const [amount, expected] of [['0', '0.00'], ['00012.3', '12.30'], ['9007199254740993.01', '9007199254740993.01'], ['9999999999999999.99', '9999999999999999.99']]) {
    assert.equal(validAmount(amount), true); assert.equal(normalizeAmount(amount), expected)
  }
  for (const amount of [0, '-0.01', '+1', ' 1', '1 ', '1e2', '1,000', '.01', '1.', '1.001', '10000000000000000', '１２', null]) {
    assert.equal(validAmount(amount), false); assert.equal(normalizeAmount(amount), null)
  }
})

test('context validation and draft identity reject invalid credentials without placing them into draft keys', () => {
  const props = context()
  assert.equal(validContext(props), true)
  for (const change of [{ appCode: 'work-orders' }, { token: '' }, { token: 'a\nb' }, { contextEpoch: 0 },
    { expiresAt: '2000-01-01T00:00:00Z' }, { tokenExpiresAt: '2000-01-01T00:00:00Z' },
    { organizationScopeIds: [child] }, { user: { id: 'bad' } }, { signal: {} }]) assert.equal(validContext({ ...props, ...change }), false)
  const controller = new AbortController(); controller.abort()
  assert.equal(validContext({ ...props, signal: controller.signal }), false)
  const key = identityKey(props)
  assert.deepEqual(JSON.parse(key), ['stores', tenant, organization, user])
  assert.equal(key.includes(props.token), false)
  assert.equal(identityKey({ ...props, token: 'renewed' }), key)
  assert.notEqual(identityKey({ ...props, organization: { ...props.organization, id: outside } }), key)
  assert.equal(validUUID(id(1)), true); assert.equal(validUUID('00000000-0000-0000-0000-000000000000'), false)
})
