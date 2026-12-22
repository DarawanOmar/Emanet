import type { ReactNode } from "react";
import { CircleUser, Cloud } from "lucide-react";
import {
  Btn,
  Card,
  Choice,
  Console,
  Crumbs,
  Faint,
  H1,
  H2,
  Head,
  HeadItem,
  Input,
  KV,
  Label,
  Mark,
  Mono,
  Notice,
  Row,
  Shot,
  Side,
  SignUp,
  Split,
  Text,
} from "./shot";
import type { GuideDef } from "./types";

/** Cloudflare R2: the sign-up page and the Cloudflare dashboard. */

const ACCOUNT = "8b0c3f4e5a6d7b8c9d0e1f2a3b4c5d6e";
const BUCKET = "emanet-backups";
const KEY_ID = "3f1c2b9a8e7d6c5b4a39281706f5e4d3";
const DASH = `dash.cloudflare.com/${ACCOUNT.slice(0, 8)}…/r2`;

function Logo() {
  return (
    <>
      <Cloud aria-hidden className="size-5 fill-[var(--s-brand)] text-[var(--s-brand)]" />
      <span className="text-[var(--s-ink)]">Cloudflare</span>
    </>
  );
}

function CfHead() {
  return (
    <Head logo={<Logo />} search="Quick search…   Ctrl K">
      <HeadItem hideNarrow>Support</HeadItem>
      <HeadItem>
        <CircleUser aria-hidden className="size-4" />
      </HeadItem>
    </Head>
  );
}

const SIDE = [
  "Account home",
  "Domains",
  "Analytics & logs",
  "Security",
  "Compute (Workers)",
  "AI",
  { label: "Storage & databases", title: true },
  { label: "R2 object storage", active: true },
  "D1 SQL database",
  "Workers KV",
  "Media",
  "Networking",
  "Manage account",
];

function Dash({ children }: { children: ReactNode }) {
  return (
    <Console head={<CfHead />} side={<Side items={SIDE} />}>
      {children}
    </Console>
  );
}

function AccountShot({ label }: { label: string }) {
  return (
    <Shot url="dash.cloudflare.com/sign-up" brand="cf" label={label} site>
      <Head logo={<Logo />} />
      <SignUp
        pitch={
          <>
            <strong>Get started with Cloudflare</strong>
            <Text tone="muted">One account for your websites, apps and storage.</Text>
            <Faint widths={["85%", "60%"]} />
          </>
        }
      >
        <H2>Create an account</H2>
        <Mark n={1}>
          <div className="flex flex-col gap-2 p-1">
            <Input label="Email" value="you@example.com" />
            <Input label="Password" value="x" password />
          </div>
        </Mark>
        <Mark n={2}>
          <span className="flex">
            <Btn>
              <span className="w-full text-center">Create Account</span>
            </Btn>
          </span>
        </Mark>
        <Text tone="small">Already have an account? Log in</Text>
      </SignUp>
    </Shot>
  );
}

function EnableShot({ label }: { label: string }) {
  return (
    <Shot url={`${DASH}/overview`} brand="cf" label={label}>
      <Dash>
        <Mark n={1}>
          <span className="block p-1">
            <H1>R2 Object Storage</H1>
          </span>
        </Mark>
        <Text tone="muted">Store large amounts of unstructured data without the costly egress fees.</Text>
        <Card>
          <H2>R2 subscription</H2>
          <KV
            items={[
              ["Storage", "10 GB-month / month free"],
              ["Class A operations", "1 million requests / month free"],
              ["Class B operations", "10 million requests / month free"],
              ["Egress (data transfer to Internet)", "Free"],
            ]}
          />
          <Split>
            <Text tone="small">You will only be charged for usage beyond the free tier.</Text>
            <Mark n={2} start>
              <Btn>Add R2 subscription to my account</Btn>
            </Mark>
          </Split>
        </Card>
      </Dash>
    </Shot>
  );
}

function BucketShot({ label }: { label: string }) {
  return (
    <Shot url={`${DASH}/new`} brand="cf" label={label}>
      <Dash>
        <Crumbs items={["R2 object storage", "Create bucket"]} />
        <H1>Create a bucket</H1>
        <Card>
          <Mark n={1}>
            <div className="p-1">
              <Input label="Bucket name" value={BUCKET} hint="Lowercase letters (a-z), numbers (0-9) and hyphens (-) only." />
            </div>
          </Mark>
          <Mark n={2}>
            <div className="flex flex-col gap-1.5 p-1">
              <Label>Location</Label>
              <Choice on label="Automatic" hint="Cloudflare picks the location closest to you." />
              <Choice label="Provide a location hint" />
              <Choice label="Specify jurisdiction" />
            </div>
          </Mark>
          <Mark n={3}>
            <div className="flex flex-col gap-1.5 p-1">
              <Label>Default storage class</Label>
              <Row>
                <Choice on label="Standard" />
                <Choice label="Infrequent Access" />
              </Row>
            </div>
          </Mark>
        </Card>
        <Split>
          <span />
          <Row>
            <Btn kind="secondary">Cancel</Btn>
            <Mark n={4} start>
              <Btn>Create bucket</Btn>
            </Mark>
          </Row>
        </Split>
      </Dash>
    </Shot>
  );
}

function TokenShot({ label }: { label: string }) {
  return (
    <Shot url={`${DASH}/api-tokens/create?type=account`} brand="cf" label={label}>
      <Dash>
        <Crumbs items={["R2 object storage", "API Tokens", "Create Account API Token"]} />
        <H1>Create Account API Token</H1>
        <Card>
          <Mark n={1}>
            <div className="p-1">
              <Input label="Token name" value="Emanet" />
            </div>
          </Mark>
          <Mark n={2}>
            <div className="flex flex-col gap-1.5 p-1">
              <Label>Permissions</Label>
              <Choice label="Admin Read & Write" />
              <Choice label="Admin Read only" />
              <Choice on label={<b>Object Read &amp; Write</b>} hint="Read, write and list objects in specific buckets." />
              <Choice label="Object Read only" />
            </div>
          </Mark>
          <Mark n={3}>
            <div className="flex flex-col gap-1.5 p-1">
              <Label>Specify bucket(s)</Label>
              <Choice label="Apply to all buckets in this account" />
              <Choice on label="Apply to specific buckets only" />
              <Input value={BUCKET} select />
            </div>
          </Mark>
          <Input label="TTL" value="Forever" select />
        </Card>
        <Split>
          <span />
          <Row>
            <Btn kind="secondary">Cancel</Btn>
            <Mark n={4} start>
              <Btn>Create Account API Token</Btn>
            </Mark>
          </Row>
        </Split>
      </Dash>
    </Shot>
  );
}

function KeysShot({ label }: { label: string }) {
  return (
    <Shot url={`${DASH}/api-tokens`} brand="cf" label={label}>
      <Dash>
        <H1>Account API token created</H1>
        <Notice tone="warn">
          Copy these values now. You will not be able to access your <b>Secret Access Key</b> again after this step.
        </Notice>
        <Card>
          <KV
            items={[
              ["Token value", <Faint key="t" widths={["70%"]} />],
              [
                "Access Key ID",
                <Mark key="id" n={1} inline>
                  <span>
                    <Mono>{KEY_ID}</Mono>
                  </span>
                </Mark>,
              ],
              [
                "Secret Access Key",
                <Mark key="s" n={2} inline>
                  <span>
                    <Mono>a9f3c1e7b5d2…8e4c06b1d7f2</Mono>
                  </span>
                </Mark>,
              ],
            ]}
          />
        </Card>
        <Card>
          <H2>Use jurisdiction-specific endpoints for S3 clients</H2>
          <KV
            items={[
              [
                "Default",
                <Mark key="d" n={3} inline>
                  <span>
                    <Mono>https://{ACCOUNT}.r2.cloudflarestorage.com</Mono>
                  </span>
                </Mark>,
              ],
              ["European Union (EU)", <Mono key="eu">https://{ACCOUNT}.eu.r2.cloudflarestorage.com</Mono>],
            ]}
          />
        </Card>
        <Split>
          <span />
          <Btn>Finish</Btn>
        </Split>
      </Dash>
    </Shot>
  );
}

export const r2Guide: GuideDef<"r2"> = {
  provider: "R2",
  brand: "cf",
  signUpUrl: "https://dash.cloudflare.com/sign-up",
  steps: [
    { key: "account", Shot: AccountShot },
    { key: "enable", Shot: EnableShot },
    { key: "bucket", Shot: BucketShot },
    { key: "token", Shot: TokenShot },
    { key: "keys", Shot: KeysShot },
  ],
  example: {
    region: "auto",
    endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
    bucket: BUCKET,
    keyId: KEY_ID,
    pathStyle: false,
  },
};
