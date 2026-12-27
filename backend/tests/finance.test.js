import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { startApi } from "./helpers.js";

let api;
let token;
before(async () => {
  api = await startApi();
});
after(() => api.close());
beforeEach(async () => {
  ({ token } = await api.createUser());
});

const get = (path, as = token) => api.request("GET", path, { token: as });
const post = (path, body, as = token) => api.request("POST", path, { token: as, body });
const del = (path, as = token) => api.request("DELETE", path, { token: as });

const income = (amount, date) =>
  post("/api/transactions", {
    type: "income", amount, description: "Salário", category: "Salário", date,
  });
const expense = (amount, category, date) =>
  post("/api/transactions", { type: "expense", amount, description: "Gasto", category, date });
const createGoal = async (target = 100_00) =>
  (await post("/api/goals", { name: "Viagem", target })).body;

test("soma o mês em centavos exatos e compara com o anterior", async () => {
  await income(1000_10, "2026-03-05");
  await expense(10, "Lazer", "2026-03-10");
  await expense(20, "Lazer", "2026-03-11");
  await expense(50_00, "Moradia", "2026-02-20");

  const { body } = await get("/api/summary?month=2026-03");
  assert.deepEqual(body.current, { income: 1000_10, expense: 30, saved: 0 });
  assert.deepEqual(body.previous, { income: 0, expense: 50_00, saved: 0 });
  assert.deepEqual(body.byCategory, [{ category: "Lazer", amount: 30 }]);
  assert.equal(body.balance, 1000_10 - 30 - 50_00);
});

test("em janeiro, o mês anterior é dezembro do outro ano", async () => {
  await income(70_00, "2025-12-31");
  const { body } = await get("/api/summary?month=2026-01");
  assert.equal(body.previous.income, 70_00);
});

test("recusa transações inválidas", async () => {
  const valid = {
    type: "expense", amount: 10_00, description: "Mercado", category: "Alimentação", date: "2026-03-01",
  };
  assert.equal((await post("/api/transactions", valid)).status, 201);

  const invalid = [
    { amount: 0 },
    { amount: -5 },
    { amount: 10.5 },
    { amount: "1000" },
    { type: "outro" },
    { description: "   " },
    { category: "Salário" }, // categoria de receita em uma despesa
    { date: "01/03/2026" },
    { date: "2026-13-01" },
    { date: "2026-02-30" }, // dia que não existe
  ];
  for (const change of invalid) {
    const res = await post("/api/transactions", { ...valid, ...change });
    assert.equal(res.status, 400, JSON.stringify(change));
  }
});

test("um usuário não vê nem altera os dados de outro", async () => {
  const tx = (await income(500_00, "2026-03-01")).body;
  const goal = await createGoal();
  const other = (await api.createUser()).token;

  assert.deepEqual((await get("/api/transactions", other)).body, []);
  assert.deepEqual((await get("/api/goals", other)).body, []);
  assert.equal((await del(`/api/transactions/${tx.id}`, other)).status, 404);
  assert.equal((await del(`/api/goals/${goal.id}`, other)).status, 404);
  const move = await post(`/api/goals/${goal.id}/move`, { kind: "deposit", amount: 1 }, other);
  assert.equal(move.status, 404);

  assert.equal((await get("/api/transactions")).body.length, 1);
  assert.equal((await get("/api/goals")).body.length, 1);
});

test("depositar numa meta reduz o saldo, mas não conta como despesa", async () => {
  await income(200_00);
  const goal = await createGoal();
  const res = await post(`/api/goals/${goal.id}/move`, { kind: "deposit", amount: 80_00 });
  assert.equal(res.status, 200);
  assert.equal(res.body.saved, 80_00);

  const { body } = await get("/api/summary");
  assert.equal(body.balance, 120_00);
  assert.equal(body.savedInGoals, 80_00);
  assert.equal(body.current.expense, 0);
  assert.equal(body.current.saved, 80_00);
});

test("não deposita mais que o saldo nem resgata mais que o guardado", async () => {
  await income(50_00);
  const goal = await createGoal();
  const move = (kind, amount) => post(`/api/goals/${goal.id}/move`, { kind, amount });

  assert.equal((await move("deposit", 50_01)).status, 400);
  assert.equal((await move("deposit", 30_00)).status, 200);
  assert.equal((await move("withdraw", 30_01)).status, 400);

  const { body } = await get("/api/summary");
  assert.equal(body.balance, 20_00);
  assert.equal(body.savedInGoals, 30_00);
});

test("excluir uma meta devolve o valor guardado para o saldo", async () => {
  await income(100_00);
  const goal = await createGoal();
  await post(`/api/goals/${goal.id}/move`, { kind: "deposit", amount: 60_00 });

  assert.equal((await del(`/api/goals/${goal.id}`)).status, 204);

  const { body } = await get("/api/summary");
  assert.equal(body.balance, 100_00);
  assert.equal(body.savedInGoals, 0);
  assert.deepEqual(body.goals, []);
});

test("movimentação de meta não pode ser excluída como transação comum", async () => {
  await income(100_00);
  const goal = await createGoal();
  await post(`/api/goals/${goal.id}/move`, { kind: "deposit", amount: 10_00 });

  const movement = (await get("/api/transactions")).body.find((tx) => tx.goalId === goal.id);
  assert.equal((await del(`/api/transactions/${movement.id}`)).status, 400);
});

test("depósito feito à noite fica com a data de Brasília, não a de UTC", async () => {
  await income(100_00, "2026-02-10");
  const goal = await createGoal();

  // 28/02 às 22h30 em Brasília já é 01/03 em UTC
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-03-01T01:30:00Z") });
  try {
    await post(`/api/goals/${goal.id}/move`, { kind: "deposit", amount: 10_00 });
  } finally {
    mock.timers.reset();
  }

  const movement = (await get("/api/transactions")).body.find((tx) => tx.goalId === goal.id);
  assert.equal(movement.date, "2026-02-28");
});
