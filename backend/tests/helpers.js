// Definidos antes de importar o app: banco em memória e segredo só para os testes
process.env.DB_PATH = ":memory:";
process.env.JWT_SECRET = "segredo-usado-somente-nos-testes-automatizados";

const { createApp } = await import("../app.js");
const { db } = await import("../db.js");

export const PASSWORD = "senha-de-teste";

let nextUser = 1;

// Sobe a API numa porta livre. Cada chamada cria um limite de tentativas novo.
export async function startApi() {
  const server = createApp().listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, { token, body } = {}) {
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  // Cadastra um usuário novo e devolve o token dele
  async function createUser() {
    const email = `pessoa${nextUser++}@teste.com`;
    await request("POST", "/auth/register", { body: { email, password: PASSWORD } });
    const login = await request("POST", "/auth/login", { body: { email, password: PASSWORD } });
    return { email, token: login.body.token };
  }

  const close = () =>
    new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });

  return { request, createUser, close };
}

export { db };
