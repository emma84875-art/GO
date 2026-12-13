// The one GO API client for the browser. Every request goes to the configured API origin. Customer data is never stored.
import config from '../config.js';
import { createApiClient } from './api-client.js';
import { accessToken } from './journey-state.js';

export const api = createApiClient({ baseUrl: config.API_BASE_URL, getToken: accessToken });
