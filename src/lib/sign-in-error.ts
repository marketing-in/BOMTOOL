/**
 * Why a sign-in failed, as the login form may tell it (21 Dec 2026). When the hosted database could not be reached the
 * form said "Email or password is incorrect" to everyone, and the raw error, with the database's address, went to
 * the browser. `authorize` now throws this one code for a fault of ours, and only a refused sign-in blames the password.
 */
export const SIGN_IN_UNAVAILABLE = "SignInUnavailable";

/** The message for next-auth's `signIn` result: "CredentialsSignin" is a wrong name or password, anything else is our fault. */
export function signInMessage(res: { error?: string | null; status?: number } | null | undefined): string {
  return res?.error === "CredentialsSignin"
    ? "Email or password is incorrect."
    : "Sign-in is not working right now: the app cannot reach its database. Your password is not the problem. Try again later, or tell your administrator.";
}
