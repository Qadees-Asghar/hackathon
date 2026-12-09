// Vercel serverless entry: reuses the compiled Express app from dist/ (built by `npm run build`).
// The database connection is opened once per function instance and reused across requests.
require('reflect-metadata');
const { createApp } = require('../dist/app');
const { AppDataSource } = require('../dist/config/data-source');

const app = createApp();
let ready = null;

module.exports = async (req, res) => {
  if (!AppDataSource.isInitialized) {
    ready = ready || AppDataSource.initialize().catch((err) => {
      ready = null;
      throw err;
    });
    await ready;
  }
  return app(req, res);
};
