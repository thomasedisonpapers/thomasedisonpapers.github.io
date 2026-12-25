# Deploying The Edison Papers on GitHub Pages

The site is plain static files with relative links. It runs unchanged at `https://<org>.github.io/` today and at a domain
later. `tests/js/site_policy.test.js` keeps it that way by refusing any root-absolute path (`/search.html`) or hard-coded
host (`github.io`) in `web/` or `builder/`.

**This project (set up 21 November):**
- **Organization:** `thomasedisonpapers`, on both GitHub and Hugging Face.
- **Site repository:** [`thomasedisonpapers/thomasedisonpapers.github.io`](https://github.com/thomasedisonpapers/thomasedisonpapers.github.io), public.
  - The site will be served at `https://thomasedisonpapers.github.io/`.
  - Pages is set to deploy from GitHub Actions.
  - Actions must be pinned to full commit SHAs, and the workflow token is read-only by default.
  - Secret scanning and push protection are on.
- **Rulesets on `main`:**
  - "No force pushes or deleting main" has no bypass;
  - "Tests must pass on main" requires the `check` job, and organization admins may bypass it.
- **Dataset:** [`thomasedisonpapers/edison-papers`](https://huggingface.co/datasets/thomasedisonpapers/edison-papers), private
  until the first upload passes the boundary checks.

## 1. Accounts (done once, by a person, in the browser)

1. **GitHub organization:** create one, for example `edison-papers`.
   - Add a second owner, so the site does not depend on one person.
   - Require two-factor sign-in under *Settings → Authentication security*.
2. **Hugging Face organization:** create one with the same name. It holds the records, images and PDFs (see `PLAN.md`).

## 2. The repository

1. **Create `<org>/<org>.github.io`** as a public repository.
   - That exact name serves the site at the root, `https://<org>.github.io/`.
   - Any other name serves it under `/<repo>/`, and those paths would change on a move to a domain, so use this name.
2. **Push this folder** to `main`.
3. **Settings → Pages → Build and deployment → Source:** choose **GitHub Actions**.
   - The deploy workflow uploads the built site straight to Pages, so built files and data never enter git history.
   - That is what makes a takedown complete.
   - Each deployment carries forward the previous static asset bundle so cached pages can still load their scripts and styles.
4. **Settings → Rules:** protect `main`.
   - The `tests` workflow must pass.
   - Force pushes and deletion are blocked.
5. **Settings → Actions → General:**
   - require actions to be pinned to a full commit SHA;
   - give the workflow token read-only access by default.
6. **Settings → Secrets and variables → Actions:**
   - **the variable `HF_DATASET_REPO`** (`thomasedisonpapers/edison-papers`): set it only once the dataset is public. The
     deploy workflow skips until it exists, and reads the dataset anonymously, so deploying needs no token.
   - **the secret `HF_TOKEN`:** a fine-grained token that can write only to the dataset. Only the harvest workflow needs it,
     to write `edisondigital/`. The publisher's uploads use the uploading machine's own sign-in.
7. **Publisher on the host:** run `publish --site-url https://<org>.github.io`, so each PDF prints the site's address.

## Uploading the dataset

`builder/upload.py` sends the publisher's output (`local/`, `volumes/`, `scans/` and `embeddings/`) to the Hugging Face dataset.
The harvester manages `edisondigital/` separately.

1. **Sign in once on the machine that uploads,** with a fine-grained token that can write only to the dataset:
   `.venv/Scripts/hf auth login`. You can also set `HF_TOKEN` for one session. The script never prints the token or takes
   it on the command line.
2. **Check, then look before sending:**
   - `python builder/mirror_scans.py --dataset out/dataset --prune-only` removes withdrawn and superseded scan files locally before a manual upload;
   - `python builder/upload.py --dataset out/dataset --check-only` runs the public-boundary check alone, offline;
   - `python builder/upload.py --dataset out/dataset --dry-run` shows how many files would be sent, replaced and removed.
3. **Upload:** `python builder/upload.py --dataset out/dataset`. The uploader validates and sends a temporary snapshot of
   the release. Scans, PDFs and vectors are hard-linked rather than copied, and it refuses to start if less than 2 GB would stay free; let the local export finish before starting. Each run:
   1. refuses to start if anything breaks the boundary:
      - a field outside the allowlist;
      - a test folder;
      - a withdrawn document's files;
      - a stray file;
      - a scan still carrying EXIF or XMP metadata;
      - a page path climbing out of its folder;
      - embeddings of an unpublished document;
   2. refuses a first upload to a repository that is already public, so first content always lands private;
   3. pre-uploads changed large files in batches of up to 100;
   4. publishes in one commit when it fits. Larger releases stage new files, switch existing records and manifests together,
      then remove unused files. If the switch itself exceeds the commit cap, the uploader stops before publishing any part;
   5. verifies the resulting commit against the local files under `local/` and `embeddings/`.

   Rerun an interrupted upload or one refused because `main` changed during the upload. The uploader compares against
   the latest commit before trying again.
4. **Making the dataset public** happens once, by hand, in the dataset's settings, after the first upload has been checked.
   Then set the repository variable `HF_DATASET_REPO` on GitHub. Run **Deploy archive** from the Actions tab or wait
   for the next push to `main`.
5. **Withdrawals:** once the publisher has withdrawn a document, replan and collect any affected embedding store.
   Collection removes unreferenced vectors and clears stale related-document results. The next upload removes the
   withdrawn files from `main`. A takedown also needs the dataset history squashed (`HfApi().super_squash_history`).
   If a planned withdrawal triggers the build's shrink guard, manually run **Deploy archive** from `main` with
   **Allow the catalogue to shrink for a planned withdrawal** enabled.

## Publishing from the host

The host keeps the site in step with the review platform, with no change to the review server itself:

1. **The scheduled task `EdisonSitePublish`** runs `deploy\host\publish-to-site.ps1` every 15 minutes:
   1. `public-folders` lists every folder with a drafted document, in both workflows, leaving out test folders. It
      reads the database read-only.
   2. `publish` writes `%USERPROFILE%\edison-site\dataset`:
      - exported folders (`data\exports\new`) are **Verified**;
      - everything else is **Under review by admin**.
   3. `embed.py` brings the arctic-embed-s vectors up to date for every transcribed document, drafts included:
      - `plan` lists only new or changed passages;
      - `encode --backend onnx` encodes them on the CPU, using Snowflake's ONNX export pinned to one revision. It needs
        no PyTorch, and its vectors match Amarel's PyTorch ones to a cosine of 0.9999;
      - `collect` folds them into the store, and `related` recomputes each document's related documents.

   4. `upload.py` sends whatever changed after local scan-cache reconciliation. After an incomplete export it keeps the public copy of
      the documents the publisher listed as left out, and of no others, while honoring explicit withdrawals. The host uploads Arctic and falls back to records alone if embedding fails.
      Other models, such as Qwen3 from Amarel, stay on `main` when their document and passage references still match the
      catalogue. Incompatible model files are removed in the same commit as the catalogue update.

   5. when the upload moved the dataset to a new revision, the script asks GitHub to rebuild the site
      (a `repository_dispatch` of type `archive-published`). This needs the token saved by `set-dispatch-token.ps1`
      (step 4 of the setup below). Without it, or when GitHub can't be reached, the run carries on and logs it.

   A run with nothing new uploads nothing. Logs are in `%USERPROFILE%\edison-site\logs`.
2. **The deploy workflow** rebuilds when the host asks it to, and also checks every 15 minutes whether the dataset's
   revision differs from the one the site serves. Either way it rebuilds only when the revision changed. GitHub runs that
   schedule only a few times a day in practice, so the host's request is what brings an edit, an acceptance or an
   export to the site within about half an hour.
3. **The publisher's code** runs from `%USERPROFILE%\edison-publisher`, a git worktree of edison-pipeline on the
   `publisher` branch, so the review server's own checkout never changes.
   - To update it, deliver a bundle (`git bundle create X.bundle <old>..main`), then on the host:
     `git fetch X.bundle main:refs/heads/publisher`, followed by `git -C ..\edison-publisher merge --ff-only publisher`.
4. **Setting it up:**
   1. clone this repository to `%USERPROFILE%\edison-archive`;
   2. create its `.venv` and run `pip install -r requirements.txt -r requirements-embed.txt`;
   3. sign in with `.venv\Scripts\hf auth login`, using a fine-grained token that can write only to the dataset;
   4. create a fine-grained GitHub token, with access to this repository only and **Contents: Read and write**
      (needed to send a `repository_dispatch`). Then run `deploy\host\set-dispatch-token.ps1` and paste it. The script
      checks the token with GitHub and saves it encrypted for your Windows account
      (`%USERPROFILE%\edison-site\github-dispatch.token`). Repeat this when the token expires; `-Remove` deletes it;
   5. run `deploy\host\install-publish-task.ps1`.
5. **To pause it:** `Disable-ScheduledTask EdisonSitePublish`.
6. **GitHub turns scheduled workflows off** in a public repository after 60 days without a commit. If that happens,
   re-enable it on the Actions tab.

## 3. Moving to a domain later

Nothing in the site's code changes; these are settings only.

1. **Choose the domain.** A Rutgers subdomain (for example `edisonpapers.rutgers.edu`) is best, because the university
   renews it. A bought domain must be renewed every year, and if it lapses every link breaks.
2. **Verify the domain first,** under *Organization settings → Pages → Add a domain*.
   - Add the TXT record GitHub shows (`_github-pages-challenge-<org>…`) and keep it forever.
   - Verifying before pointing DNS at GitHub stops anyone else from claiming the domain for their own Pages site.
3. **Point DNS at GitHub:**
   - a subdomain gets a `CNAME` record to `<org>.github.io`;
   - a bare domain gets the `A` and `AAAA` records listed in GitHub's "Managing a custom domain" page.
4. **Repository Settings → Pages → Custom domain:** enter the domain, wait for the DNS check, then tick **Enforce HTTPS**.
5. **Republish with the new address:** `publish --site-url https://<domain>`. Each PDF's stamp includes the address, so the
   publisher remakes every PDF by itself.
6. **Check:**
   - an old link such as `https://<org>.github.io/document.html?id=E2002AAA` must answer
     `301 Moved Permanently` to the same path and query on the new domain;
   - then run the link check.

### What carries over, and what does not

- **Old links keep working.** GitHub answers every `github.io` request with a permanent redirect to the same path and query
  on the domain. It was tested on 21 November against `jupyter.github.io/about?x=1`, which redirects to `jupyter.org/about?x=1`.
  - The redirect lasts only while the repository exists and Pages stays on, so never delete the repository, rename the
    organization, or switch Pages off.
- **Citations keep working.** "Cite this" gives the document's own address, `document.html?id=…`, which the redirect carries
  over.
- **PDFs already downloaded** keep the old address in their stamp, which still redirects.
- **The data does not move.** Hugging Face and the Content Security Policy (`'self'` plus Hugging Face's hosts) do not
  depend on the site's address.
- **Search engines move their entries** to the new address, because the redirect is permanent.
- **Each visitor's saved preferences** (theme, the viewer's divider, recent searches) start fresh once. Browsers keep them
  per address, so this cannot be carried over.
