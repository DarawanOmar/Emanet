"use client";

import { useState } from "react";
import { Field } from "@/components/field";
import { CodeBlock } from "@/components/form";

/**
 * The AWS IAM policy that lets Emanet use one bucket and nothing
 * else, filled in with the bucket's name as it's typed. Exactly what the app
 * calls: HeadBucket (ListBucket), uploads incl. multipart (PutObject,
 * AbortMultipartUpload), reads and deletes by version.
 */
export function PolicyBlock({ label, hint }: { label: string; hint: string }) {
  const [bucket, setBucket] = useState("");
  const name = bucket.trim().toLowerCase() || "my-backups";
  const policy = JSON.stringify(
    {
      Version: "2012-10-17",
      Statement: [
        { Sid: "Bucket", Effect: "Allow", Action: "s3:ListBucket", Resource: `arn:aws:s3:::${name}` },
        {
          Sid: "Objects",
          Effect: "Allow",
          Action: [
            "s3:PutObject",
            "s3:GetObject",
            "s3:GetObjectVersion",
            "s3:DeleteObject",
            "s3:DeleteObjectVersion",
            "s3:AbortMultipartUpload",
          ],
          Resource: `arn:aws:s3:::${name}/*`,
        },
      ],
    },
    null,
    2,
  );

  return (
    <div className="space-y-3">
      <Field
        label={label}
        hint={hint}
        ltr
        autoCapitalize="none"
        spellCheck={false}
        placeholder="my-backups"
        value={bucket}
        onChange={(e) => setBucket(e.target.value)}
      />
      <CodeBlock value={policy} label="IAM policy JSON" multiline />
    </div>
  );
}
