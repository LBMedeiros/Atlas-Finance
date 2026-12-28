import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { db, PASSWORD, startApi } from "./helpers.js";

let api;
before(async () => {
  api = await startApi();
});
after(() => api.close());

const register = (body) => api.request("POST", "/auth/register", { body });
const login = (body) => api.request("POST", "/auth/login", { body });

test("cadastra, guarda a senha com hash e permite entrar", async () => {
  const email = "ana@teste.com";
  assert.equal((await register({ email, password: PASSWORD })).status, 201);

  const saved = db.prepare("SELECT password FROM users WHERE email = ?").get(email);
  assert.notEqual(saved.password, PASSWORD);
  assert.match(saved.password, /^\$2[aby]\$/);

  const res = await login({ email, password: PASSWORD });
  assert.equal(res.status, 200);
  assert.ok(res.body.token);
});

test("recusa email inválido e senha curta", async () => {
  assert.equal((await register({ email: "sem-arroba", password: PASSWORD })).status, 400);
  assert.equal((await register({ email: "curta@teste.com", password: "12345" })).status, 400);
});

test("não aceita o mesmo email duas vezes, nem com maiúsculas", async () => {
  await register({ email: "bia@teste.com", password: PASSWORD });
  const res = await register({ email: "BIA@Teste.com", password: PASSWORD });
  assert.equal(res.status, 409);
});

test("senha errada e email inexistente dão a mesma resposta", async () => {
  await register({ email: "caio@teste.com", password: PASSWORD });
  const wrongPassword = await login({ email: "caio@teste.com", password: "outra-senha" });
  const unknownEmail = await login({ email: "ninguem@teste.com", password: PASSWORD });

  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.deepEqual(wrongPassword.body, unknownEmail.body);
});

test("rotas da API exigem um token válido", async () => {
  assert.equal((await api.request("GET", "/api/summary")).status, 401);

  const forged = jwt.sign({ email: "ana@teste.com" }, "segredo-errado");
  assert.equal((await api.request("GET", "/api/summary", { token: forged })).status, 401);

  const expired = jwt.sign({ email: "ana@teste.com" }, process.env.JWT_SECRET, { expiresIn: -1 });
  assert.equal((await api.request("GET", "/api/summary", { token: expired })).status, 401);
});

test("bloqueia depois de 20 tentativas de login", async () => {
  const limited = await startApi();
  try {
    const attempt = () =>
      limited.request("POST", "/auth/login", { body: { email: "x@teste.com", password: "errada" } });

    for (let i = 0; i < 20; i++) assert.equal((await attempt()).status, 401);

    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  } finally {
    await limited.close();
  }
});
