/**
 * Provisionne le premier compte en déléguant entièrement le flux au service
 * Aura Auth. Cette fonction ne fixe aucun rôle ni champ privilégié.
 */
export async function provisionOwner({
  db,
  auth,
  email,
  password,
  displayName,
  registrationCode,
  emailToken,
  ip = "127.0.0.1",
} = {}) {
  const existing = await db.get("SELECT count(*) AS count FROM aura_users")
  if (Number(existing?.count ?? 0) > 0) {
    const error = new Error("Un compte existe déjà. Le provisionnement initial n'est plus disponible.")
    error.code = "owner_already_exists"
    throw error
  }

  return auth.register({
    email,
    password,
    displayName: displayName || undefined,
    code: registrationCode,
    ip,
    ...(emailToken ? { emailToken } : {}),
  })
}
