import type { ReactNode } from "react";
import { Cloud } from "lucide-react";
import { CodeBlock } from "@/components/form";
import {
  Btn,
  Card,
  Choice,
  Console,
  H1,
  H2,
  Head,
  Input,
  KV,
  Label,
  Mark,
  Mono,
  Notice,
  Row,
  Shot,
  Side,
  Split,
  Text,
} from "./shot";
import type { GuideDef } from "./types";

/** Google Drive: the Google Cloud console, where the owner makes the client Emanet signs in with. */

const CLIENT_ID = "482915036471-k7v2m9q4x1c8.apps.googleusercontent.com";

function CloudHead() {
  return (
    <Head
      logo={
        <>
          <Cloud aria-hidden className="size-5 text-[var(--s-brand)]" />
          <span>Google Cloud</span>
        </>
      }
      search="Search for resources, docs, products"
    >
      <Btn kind="secondary">Emanet ▾</Btn>
    </Head>
  );
}

const authSide = (active: "Overview" | "Audience" | "Clients") => [
  { label: "Google Auth Platform", title: true },
  ...["Overview", "Branding", "Audience", "Clients", "Data Access"].map((label) => ({ label, active: label === active })),
];

function Auth({ active, children }: { active: "Overview" | "Audience" | "Clients"; children: ReactNode }) {
  return (
    <Console head={<CloudHead />} side={<Side items={authSide(active)} />}>
      {children}
    </Console>
  );
}

function ProjectShot({ label }: { label: string }) {
  return (
    <Shot url="console.cloud.google.com/apis/library/drive.googleapis.com" brand="gd" label={label}>
      <Head
        logo={
          <>
            <Cloud aria-hidden className="size-5 text-[var(--s-brand)]" />
            <span>Google Cloud</span>
          </>
        }
      >
        <span className="block pt-2">
          <Mark n={1} start>
            <Btn kind="secondary">Emanet ▾</Btn>
          </Mark>
        </span>
      </Head>
      <div className="flex flex-col gap-3 p-4">
        <Mark n={2}>
          <span className="block p-1">
            <H1>Google Drive API</H1>
          </span>
        </Mark>
        <Text tone="muted">Google Enterprise API</Text>
        <Text>Create and manage resources in Google Drive.</Text>
        <Row>
          <Mark n={3}>
            <Btn>Enable</Btn>
          </Mark>
          <Btn kind="secondary">Try this API</Btn>
        </Row>
      </div>
    </Shot>
  );
}

function ConsentShot({ label }: { label: string }) {
  return (
    <Shot url="console.cloud.google.com/auth/audience" brand="gd" label={label}>
      <Auth active="Audience">
        <H1>Audience</H1>
        <Card>
          <Mark n={1}>
            <div className="p-1">
              <Input label="App name" value="Emanet" />
            </div>
          </Mark>
          <Mark n={2}>
            <div className="flex flex-col gap-1.5 p-1">
              <Label>Audience</Label>
              <Choice label="Internal" hint="Only available to users within your organization." />
              <Choice on label={<b>External</b>} hint="Available to any user with a Google Account." />
            </div>
          </Mark>
        </Card>
        <Card>
          <H2>Publishing status</H2>
          <Split>
            <Text>Testing</Text>
            <Mark n={3} start>
              <Btn>Publish app</Btn>
            </Mark>
          </Split>
        </Card>
      </Auth>
    </Shot>
  );
}

function ClientShot({ label }: { label: string }) {
  return (
    <Shot url="console.cloud.google.com/auth/clients/create" brand="gd" label={label}>
      <Auth active="Clients">
        <Mark n={1}>
          <span className="block p-1">
            <H1>Create OAuth client ID</H1>
          </span>
        </Mark>
        <Card>
          <Mark n={2}>
            <div className="flex flex-col gap-2 p-1">
              <Input label="Application type" value="Web application" select />
              <Input label="Name" value="Emanet" />
            </div>
          </Mark>
          <Mark n={3}>
            <div className="flex flex-col gap-2 p-1">
              <Label>Authorized redirect URIs</Label>
              <Input label="URIs 1" value="https://backup.example.com/api/google/callback" />
              <span>
                <Btn kind="secondary">+ Add URI</Btn>
              </span>
            </div>
          </Mark>
        </Card>
        <Row>
          <Mark n={4}>
            <Btn>Create</Btn>
          </Mark>
          <Btn kind="secondary">Cancel</Btn>
        </Row>
      </Auth>
    </Shot>
  );
}

function KeysShot({ label }: { label: string }) {
  return (
    <Shot url="console.cloud.google.com/auth/clients" brand="gd" label={label}>
      <Auth active="Clients">
        <H1>OAuth client created</H1>
        <Notice tone="warn">Copy the client secret now. You can&apos;t see it again after closing this window.</Notice>
        <Card>
          <KV
            items={[
              [
                "Client ID",
                <Mark key="id" n={1} inline>
                  <span>
                    <Mono>{CLIENT_ID}</Mono>
                  </span>
                </Mark>,
              ],
              [
                "Client secret",
                <Mark key="s" n={2} inline>
                  <span>
                    <Mono>GOCSPX-…</Mono>
                  </span>
                </Mark>,
              ],
              ["Status", "Enabled"],
            ]}
          />
        </Card>
        <Split>
          <span />
          <Btn>OK</Btn>
        </Split>
      </Auth>
    </Shot>
  );
}

export const driveGuide: GuideDef<"drive"> = {
  provider: "GDRIVE",
  brand: "gd",
  signUpUrl: "https://console.cloud.google.com/projectcreate",
  signUpName: "Google Cloud",
  steps: [
    { key: "project", Shot: ProjectShot },
    { key: "consent", Shot: ConsentShot },
    {
      key: "client",
      Shot: ClientShot,
      extra: (_, { redirectUri }) => <CodeBlock value={redirectUri} />,
    },
    { key: "keys", Shot: KeysShot },
  ],
};
