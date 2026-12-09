/**
 * Runs before every test file, before any app module is imported.
 * Forces the test database so tests never touch development data.
 * dotenv does not override variables that are already set.
 */
process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME ?? 'syncguard_test';
