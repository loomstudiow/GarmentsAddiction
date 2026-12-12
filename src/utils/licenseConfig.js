export const LICENSE_PUBLIC_JWK = {
  "kty": "EC",
  "x": "EDW3lJo60OHhokl13hpVrcwbkz1OTWF-E1Aru573w-4",
  "y": "oLB1yxgAnXnGK0iL3hs4KFu5xO8NC7uGJi6TM14G55o",
  "crv": "P-256"
};

export const LICENSE_API_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_LICENSE_API_URL) || 'http://localhost:8787';

export const ADMIN_CONTACT_LABEL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_ADMIN_CONTACT) || 'support@garmentsaddiction.com';
