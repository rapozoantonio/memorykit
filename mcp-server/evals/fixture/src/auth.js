// Refreshes an expired session token.
export async function refreshSession(user) {
  return await api.post("/token/refresh", { token: user.refresh_token });
}
