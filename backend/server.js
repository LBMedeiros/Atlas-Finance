// Precisa ser o primeiro import: carrega o .env antes dos outros módulos lerem process.env
import "dotenv/config";
import { createApp } from "./app.js";
import { db } from "./db.js";

const PORT = process.env.PORT || 3000;

const server = createApp().listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
});

// Fecha o banco direito ao parar o servidor (Ctrl+C ou deploy)
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
