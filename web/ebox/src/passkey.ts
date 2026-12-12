/**
 * WebAuthn's binary fields travel as base64url. These turn the gateway's
 * registration options into what the browser takes, and the new credential
 * back into what the gateway checks (as the main site does).
 */

const toBuffer = (value?: string | null): ArrayBuffer => {
  if (!value) return new ArrayBuffer(0)
  const binary = atob((value + '='.repeat((4 - (value.length % 4)) % 4)).replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

const toBase64Url = (buffer: ArrayBuffer | ArrayBufferLike): string => {
  let binary = ''
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

type Options = { challenge: string; user: { id: string }; excludeCredentials?: { id: string }[]; attestationFormats?: unknown[] } & Record<string, unknown>

/** Asks the browser to make a Passkey for the gateway's options; resolves to the credential the gateway checks. */
export async function createPasskey(payload: unknown): Promise<Record<string, unknown>> {
  const wrapped = payload as { publicKey?: Options; response?: Options } | null
  const options = wrapped?.publicKey ?? wrapped?.response
  if (!options) throw new Error('Unable to read the Passkey options')
  const publicKey = {
    ...options,
    challenge: toBuffer(options.challenge),
    user: { ...options.user, id: toBuffer(options.user.id) },
    excludeCredentials: options.excludeCredentials?.map((item) => ({ ...item, id: toBuffer(item.id) })),
  } as unknown as PublicKeyCredentialCreationOptions
  if (Array.isArray(options.attestationFormats) && options.attestationFormats.length === 0) delete (publicKey as unknown as Record<string, unknown>).attestationFormats
  const credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null
  if (!credential) throw new Error('Passkey creation was cancelled')
  const response = credential.response as AuthenticatorAttestationResponse
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    response: {
      attestationObject: toBase64Url(response.attestationObject),
      clientDataJSON: toBase64Url(response.clientDataJSON),
      transports: response.getTransports?.(),
    },
    clientExtensionResults: credential.getClientExtensionResults?.() ?? {},
  }
}
