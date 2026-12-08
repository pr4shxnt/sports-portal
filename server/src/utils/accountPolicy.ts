export const PERMANENT_ACCOUNT_EMAIL = "sportsclub@sunway.edu.np";

export const isPermanentAccount = (email: string) =>
  email.trim().toLowerCase() === PERMANENT_ACCOUNT_EMAIL;
