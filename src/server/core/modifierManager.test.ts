import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import { closeDb, initDb, listBranches, listCategories, listProducts, replaceCategories } from '../db.ts';
import type {
  ModifierDisplaySettings,
  ModifierGroup,
  ModifierGroupListItem,
  ModifierGroupUsageMap,
  ModifierSimulationResult,
} from '../../types/domain.ts';

test('Chapter 18 (ARC-081, ARC-088): Full Modifier Manager, Single-Edit Propagation, Blocking Diagnostics, Governed Deletion, Simulator & Honest AI Endpoint', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch18-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevGoogleKey = process.env.GOOGLE_API_KEY;

  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;

  let appServer: http.Server | null = null;

  t.after(async () => {
    appServer?.closeAllConnections?.();
    if (appServer) {
      await new Promise<void>((resolve) => appServer!.close(() => resolve()));
    }
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = prevGoogleKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await closeDb();
  const db = await initDb();
  const { app } = createApp();
  appServer = http.createServer(app);
  await new Promise<void>((resolve) => appServer!.listen(0, '127.0.0.1', resolve));
  const { port } = appServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Bootstrap initial Super Admin
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Admin Ch18',
      email: 'admin-ch18@restavo.local',
      password: 'StrongPassword123!',
    }),
  });
  assert.equal(setupRes.status, 201);
  const { token } = (await setupRes.json()) as { token: string };
  assert.ok(token);

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const [products, categories, branches] = await Promise.all([
    listProducts(db),
    listCategories(db),
    listBranches(db),
  ]);
  assert.ok(products.length >= 2);
  assert.ok(categories.length >= 1);
  assert.ok(branches.length >= 1);

  const targetProduct = products[0];
  const targetCategory = categories.find((c) => c.id === targetProduct.categoryId) ?? categories[0];
  const targetBranch = branches[0];

  // 1. DoD #2: Impossible modifier configurations are strictly blocked (422 INVALID_MODIFIER_CONFIG)
  const emptyReqRes = await fetch(`${baseUrl}/api/v1/admin/modifiers`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'Пустая обязательная',
      type: 'single_required',
      minSelect: 1,
      maxSelect: 1,
      options: [],
    }),
  });
  assert.equal(emptyReqRes.status, 422);
  const emptyReqErr = (await emptyReqRes.json()) as { error: { code: string } };
  assert.equal(emptyReqErr.error.code, 'INVALID_MODIFIER_CONFIG');

  const allStoppedRes = await fetch(`${baseUrl}/api/v1/admin/modifiers`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'Всё в стопе',
      type: 'single_required',
      minSelect: 1,
      maxSelect: 1,
      options: [
        { id: 'mo-stopped-1', name: 'Нет в наличии', priceMode: 'delta', priceValue: 50, inStock: false },
      ],
    }),
  });
  assert.equal(allStoppedRes.status, 422);
  const allStoppedErr = (await allStoppedRes.json()) as { error: { code: string } };
  assert.equal(allStoppedErr.error.code, 'INVALID_MODIFIER_CONFIG');

  const minGtMaxRes = await fetch(`${baseUrl}/api/v1/admin/modifiers`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'Мин больше макс',
      type: 'multi',
      minSelect: 4,
      maxSelect: 2,
      options: [
        { id: 'mo-a', name: 'А', priceMode: 'delta', priceValue: 10, inStock: true },
        { id: 'mo-b', name: 'Б', priceMode: 'delta', priceValue: 20, inStock: true },
      ],
    }),
  });
  assert.equal(minGtMaxRes.status, 422);
  const minGtMaxErr = (await minGtMaxRes.json()) as { error: { code: string } };
  assert.equal(minGtMaxErr.error.code, 'INVALID_MODIFIER_CONFIG');

  // 2. Create a valid modifier group with branch price override & KBJU
  const createRes = await fetch(`${baseUrl}/api/v1/admin/modifiers`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'Сырные бортики (тест)',
      description: 'Выберите дополнительный бортик',
      type: 'multi',
      minSelect: 0,
      maxSelect: 2,
      freeUnitsIncluded: 0,
      options: [
        {
          id: 'mo-cheese-rim',
          name: 'Сыр моцарелла в борте',
          priceMode: 'delta',
          priceValue: 80,
          inStock: true,
          weightDeltaGrams: 55,
          kcalDelta: 140,
          proteinDelta: 9,
          fatDelta: 10,
          carbsDelta: 2,
          branchPrices: { [targetBranch.id]: 110 },
        },
        {
          id: 'mo-garlic-rim',
          name: 'Чесночный соус',
          priceMode: 'delta',
          priceValue: 40,
          inStock: true,
          weightDeltaGrams: 25,
          kcalDelta: 60,
        },
      ],
    }),
  });
  assert.equal(createRes.status, 201);
  const createdBody = (await createRes.json()) as { group: ModifierGroup };
  const createdGroup = createdBody.group;
  assert.ok(createdGroup.id);

  // Self-dependency PATCH must also be blocked with 422 INVALID_MODIFIER_CONFIG
  const selfDepRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/${createdGroup.id}`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({
      dependsOn: {
        groupId: createdGroup.id,
        optionId: 'mo-cheese-rim',
        mode: 'show_if_selected',
      },
    }),
  });
  assert.equal(selfDepRes.status, 422);
  const selfDepErr = (await selfDepRes.json()) as { error: { code: string } };
  assert.equal(selfDepErr.error.code, 'INVALID_MODIFIER_CONFIG');

  // 3. Assign group to category so product inherits it
  await replaceCategories(
    db,
    categories.map((c) =>
      c.id === targetCategory.id
        ? { ...c, groupModifierIds: [...(c.groupModifierIds ?? []), createdGroup.id] }
        : c,
    ),
  );

  // 4. DoD #1: Simulate before edit (global + branch override) & verify single-edit propagation
  const simGlobalBeforeRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/simulate`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      productId: targetProduct.id,
      selections: { [createdGroup.id]: { 'mo-cheese-rim': 1 } },
    }),
  });
  assert.equal(simGlobalBeforeRes.status, 200);
  const simGlobalBefore = ((await simGlobalBeforeRes.json()) as { simulation: ModifierSimulationResult }).simulation;
  assert.equal(simGlobalBefore.unitPrice, simGlobalBefore.basePrice + 80);
  assert.equal(simGlobalBefore.weightGrams, targetProduct.weightGrams + 55);
  assert.equal(simGlobalBefore.kcal, targetProduct.kcal + 140);
  const traceEntry = simGlobalBefore.inheritanceTrace.find((tr) => tr.groupId === createdGroup.id);
  assert.ok(traceEntry);
  assert.equal(traceEntry.origin, 'category');

  const simBranchBeforeRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/simulate`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      productId: targetProduct.id,
      branchId: targetBranch.id,
      selections: { [createdGroup.id]: { 'mo-cheese-rim': 1 } },
    }),
  });
  assert.equal(simBranchBeforeRes.status, 200);
  const simBranchBefore = ((await simBranchBeforeRes.json()) as { simulation: ModifierSimulationResult }).simulation;
  assert.equal(simBranchBefore.unitPrice, simBranchBefore.basePrice + 110);

  // Edit price ONCE in modifier group (80 -> 145) and verify immediate propagation
  const updatedOptions = createdGroup.options.map((opt) =>
    opt.id === 'mo-cheese-rim' ? { ...opt, priceValue: 145 } : opt,
  );
  const patchRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/${createdGroup.id}`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ options: updatedOptions }),
  });
  assert.equal(patchRes.status, 200);

  const simGlobalAfterRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/simulate`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      productId: targetProduct.id,
      selections: { [createdGroup.id]: { 'mo-cheese-rim': 1 } },
    }),
  });
  assert.equal(simGlobalAfterRes.status, 200);
  const simGlobalAfter = ((await simGlobalAfterRes.json()) as { simulation: ModifierSimulationResult }).simulation;
  assert.equal(simGlobalAfter.unitPrice, simGlobalAfter.basePrice + 145);

  // Branch override (+110) must still be preserved
  const simBranchAfterRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/simulate`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      productId: targetProduct.id,
      branchId: targetBranch.id,
      selections: { [createdGroup.id]: { 'mo-cheese-rim': 1 } },
    }),
  });
  assert.equal(simBranchAfterRes.status, 200);
  const simBranchAfter = ((await simBranchAfterRes.json()) as { simulation: ModifierSimulationResult }).simulation;
  assert.equal(simBranchAfter.unitPrice, simBranchAfter.basePrice + 110);

  // 5. Duplicate & Reorder persistence
  const dupRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/${createdGroup.id}/duplicate`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ name: 'Сырные бортики (VIP)' }),
  });
  assert.equal(dupRes.status, 201);
  const dupGroup = ((await dupRes.json()) as { group: ModifierGroup }).group;
  assert.notEqual(dupGroup.id, createdGroup.id);
  assert.notEqual(dupGroup.options[0].id, createdGroup.options[0].id);

  const listBeforeReorderRes = await fetch(`${baseUrl}/api/v1/admin/modifiers`, { headers: authHeaders });
  assert.equal(listBeforeReorderRes.status, 200);
  const listBefore = (await listBeforeReorderRes.json()) as { items: ModifierGroupListItem[] };
  const reversedIds = [...listBefore.items.map((i) => i.group.id)].reverse();

  const reorderRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/reorder`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ orderedIds: reversedIds }),
  });
  assert.equal(reorderRes.status, 200);

  const listAfterReorderRes = await fetch(`${baseUrl}/api/v1/admin/modifiers`, { headers: authHeaders });
  assert.equal(listAfterReorderRes.status, 200);
  const listAfter = (await listAfterReorderRes.json()) as { items: ModifierGroupListItem[] };
  assert.deepEqual(
    listAfter.items.map((i) => i.group.id),
    reversedIds,
  );

  // Search filter
  const searchRes = await fetch(
    `${baseUrl}/api/v1/admin/modifiers?q=${encodeURIComponent('VIP')}&type=multi`,
    { headers: authHeaders },
  );
  assert.equal(searchRes.status, 200);
  const searchBody = (await searchRes.json()) as { items: ModifierGroupListItem[] };
  assert.equal(searchBody.items.length, 1);
  assert.equal(searchBody.items[0].group.id, dupGroup.id);

  // 6. Governed Deletion (422 MODIFIER_GROUP_IN_USE without forceDetach -> 200 with forceDetach)
  const depsRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/${createdGroup.id}/dependencies`, {
    headers: authHeaders,
  });
  assert.equal(depsRes.status, 200);
  const { usage } = (await depsRes.json()) as { usage: ModifierGroupUsageMap };
  assert.equal(usage.canDeleteDirectly, false);
  assert.ok(usage.categories.some((c) => c.id === targetCategory.id));

  const delBlockedRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/${createdGroup.id}`, {
    method: 'DELETE',
    headers: authHeaders,
    body: JSON.stringify({ forceDetach: false }),
  });
  assert.equal(delBlockedRes.status, 422);
  const delBlockedErr = (await delBlockedRes.json()) as { error: { code: string } };
  assert.equal(delBlockedErr.error.code, 'MODIFIER_GROUP_IN_USE');

  const delForcedRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/${createdGroup.id}`, {
    method: 'DELETE',
    headers: authHeaders,
    body: JSON.stringify({ forceDetach: true }),
  });
  assert.equal(delForcedRes.status, 200);
  const delForcedBody = (await delForcedRes.json()) as {
    ok: boolean;
    detachedCategoriesCount: number;
  };
  assert.equal(delForcedBody.ok, true);
  assert.equal(delForcedBody.detachedCategoriesCount, 1);

  // 7. Display Settings round-trip (Admin + Public)
  const saveDisplayRes = await fetch(`${baseUrl}/api/v1/admin/modifiers/display-settings`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      defaultSlotLayout: 'cards',
      showPricesOnOptions: true,
      showNutritionDeltas: false,
      collapseOptionalGroups: true,
      showExclusionBadges: true,
      showFreeUnitsHint: false,
    }),
  });
  assert.equal(saveDisplayRes.status, 200);

  const pubDisplayRes = await fetch(`${baseUrl}/api/v1/public/modifiers/display-settings`);
  assert.equal(pubDisplayRes.status, 200);
  const { settings } = (await pubDisplayRes.json()) as { settings: ModifierDisplaySettings };
  assert.equal(settings.defaultSlotLayout, 'cards');
  assert.equal(settings.showNutritionDeltas, false);
  assert.equal(settings.collapseOptionalGroups, true);

  // 8. Honest AI Modifier Suggestion Endpoint (503 AI_API_KEY_NOT_CONFIGURED when GEMINI_API_KEY unset)
  const aiRes = await fetch(`${baseUrl}/api/v1/ai/modifiers/suggest`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      dishName: 'Пицца Пепперони',
      mode: 'suggest_group',
    }),
  });
  assert.equal(aiRes.status, 503);
  const aiErr = (await aiRes.json()) as { error: { code: string } };
  assert.equal(aiErr.error.code, 'AI_API_KEY_NOT_CONFIGURED');
});
