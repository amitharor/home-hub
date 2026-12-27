// Passkey sign-in. One owner, any number of passkeys.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { Store } from "./store.js";

export const SESSION_DAYS = 90;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export const same = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

export class AuthError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export class Auth {
  readonly origin: string;
  private rpID: string;
  private flows = new Map<string, { kind: "register" | "login"; challenge: string; expires: number }>();
  private wrongCodes = { count: 0, until: 0 };

  constructor(publicUrl: string, private setupCode: string, private store: Store) {
    const url = new URL(publicUrl);
    this.origin = url.origin;
    this.rpID = url.hostname;
  }

  signedIn(session: string) { return session !== "" && this.store.hasSession(hash(session), new Date()); }
  signOut(session: string) { this.store.endSession(hash(session)); }

  private startSession() {
    const token = randomBytes(32).toString("base64url");
    this.store.addSession(hash(token), new Date(Date.now() + SESSION_DAYS * 86_400_000));
    return token;
  }

  private startFlow(kind: "register" | "login", challenge: string) {
    for (const [id, flow] of this.flows) if (flow.expires < Date.now()) this.flows.delete(id);
    if (this.flows.size > 1000) this.flows.clear();
    const id = randomBytes(16).toString("base64url");
    this.flows.set(id, { kind, challenge, expires: Date.now() + 5 * 60_000 });
    return id;
  }

  private takeFlow(id: string, kind: "register" | "login") {
    const flow = this.flows.get(id);
    this.flows.delete(id); // each challenge works once
    if (!flow || flow.kind !== kind || flow.expires < Date.now()) throw new AuthError("That took too long. Try again.");
    return flow.challenge;
  }

  // A new passkey needs an existing sign-in, or the setup code while no passkey exists yet.
  private mayRegister(signedIn: boolean, code: string) {
    if (signedIn) return;
    if (this.store.passkeys().length) throw new AuthError("This hub already has a passkey. Sign in with it.", 403);
    if (this.wrongCodes.count >= 10 && this.wrongCodes.until > Date.now()) throw new AuthError("Too many wrong codes. Wait 15 minutes.", 429);
    if (this.setupCode.length < 8 || !same(code, this.setupCode)) {
      const count = this.wrongCodes.until > Date.now() ? this.wrongCodes.count + 1 : 1;
      this.wrongCodes = { count, until: Date.now() + 15 * 60_000 };
      throw new AuthError("Wrong setup code.", 403);
    }
  }

  async registerOptions(signedIn: boolean, code: string) {
    this.mayRegister(signedIn, code);
    const options = await generateRegistrationOptions({
      rpName: "Home hub", rpID: this.rpID, userName: "owner", userID: new TextEncoder().encode("owner"),
      excludeCredentials: this.store.passkeys().map(p => ({ id: p.id })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    return { options, flow: this.startFlow("register", options.challenge) };
  }

  async register(signedIn: boolean, code: string, flow: string, response: any) {
    this.mayRegister(signedIn, code);
    const result = await verifyRegistrationResponse({
      response, expectedChallenge: this.takeFlow(flow, "register"),
      expectedOrigin: this.origin, expectedRPID: this.rpID,
    });
    if (!result.verified) throw new AuthError("The passkey could not be verified.");
    const { id, publicKey, counter } = result.registrationInfo.credential;
    this.store.addPasskey(id, publicKey, counter);
    return this.startSession();
  }

  async loginOptions() {
    const options = await generateAuthenticationOptions({ rpID: this.rpID, userVerification: "required" });
    return { options, flow: this.startFlow("login", options.challenge) };
  }

  async login(flow: string, response: any) {
    const challenge = this.takeFlow(flow, "login");
    const passkey = this.store.passkeys().find(p => p.id === response?.id);
    if (!passkey) throw new AuthError("That passkey is not registered here.", 403);
    const result = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: this.origin, expectedRPID: this.rpID,
      credential: { id: passkey.id, publicKey: new Uint8Array(passkey.publicKey), counter: passkey.counter },
    });
    if (!result.verified) throw new AuthError("The passkey could not be verified.", 403);
    this.store.setCounter(passkey.id, result.authenticationInfo.newCounter);
    return this.startSession();
  }
}
