#!/usr/bin/env python3
"""Retry an iPhone build whose jobs GitHub never started.

    GITHUB_TOKEN=... python3 scripts/ios_retry.py <run id>
    python3 scripts/ios_retry.py <run id> --check      (only says what it would do)

On 2027-01-01 two of the six monthly builds (trip, hoadesk) waited 15 minutes
for a macOS runner, and GitHub gave up: "The job was not acquired by Runner of
type hosted even after multiple attempts". Nothing was wrong with the apps, but
the whole run failed, and the TestFlight public links step was skipped for the
four that had built.

So: when every job that went wrong never reached a runner, wait, re-run just
those jobs, and try again once more after a longer wait. A job that did start
and then failed is a real failure, and is left alone for a person to read.
After a re-run passes, the TestFlight public links workflow is started here:
events made with a workflow's own token do not normally start other workflows,
apart from a dispatch like this one. That script is safe to run twice.

Stdlib only. No Apple key is used here, only the job's GitHub token.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = 'https://api.github.com'
REPO = os.environ.get('GITHUB_REPOSITORY') or 'eRock35/eriks-projects'
PUBLIC_LINKS = 'testflight-public.yml'
WAITS = (30 * 60, 120 * 60)   # before the first and the second retry
POLL = 60
DEADLINE = 340 * 60           # inside the workflow's 350 minutes
BAD = ('failure', 'cancelled', 'timed_out', 'startup_failure')


def call(method, path, body=None):
    headers = {'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
               'User-Agent': 'ios-retry'}
    if os.environ.get('GITHUB_TOKEN'):
        headers['Authorization'] = 'Bearer ' + os.environ['GITHUB_TOKEN']
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(f'{API}/repos/{REPO}{path}', data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read()
    return json.loads(raw) if raw.strip() else {}


def never_started(job):
    """GitHub gave up before a runner took the job: no runner, no steps."""
    return job.get('conclusion') in BAD and not job.get('runner_name') and not job.get('steps')


def verdict(run, jobs):
    """(what to do, the job names behind it): 'retry', 'ok' or 'leave'."""
    if run.get('conclusion') == 'success':
        return 'ok', []
    # Someone pressing Cancel ends the whole run as 'cancelled'; respect that.
    if run.get('conclusion') != 'failure':
        return 'leave', []
    bad = [j for j in jobs if j.get('conclusion') in BAD]
    real = [j['name'] for j in bad if not never_started(j)]
    if real or not bad:
        return 'leave', real
    return 'retry', [j['name'] for j in bad]


def look(run_id):
    run = call('GET', f'/actions/runs/{run_id}')
    # filter=latest: each job's newest attempt.
    jobs = call('GET', f'/actions/runs/{run_id}/jobs?filter=latest&per_page=100')['jobs']
    return run, jobs


def wait_for(run_id, attempt, deadline):
    """The run once its new attempt has finished, or None when out of time."""
    while time.monotonic() < deadline:
        time.sleep(POLL)
        try:
            run, jobs = look(run_id)
        except (urllib.error.URLError, TimeoutError) as e:
            print(f'GitHub did not answer ({e}); asking again.', flush=True)
            continue
        if run.get('run_attempt', 1) >= attempt and run.get('status') == 'completed':
            return run, jobs
    return None


def main(argv):
    run_id = int(argv[0])
    check = '--check' in argv[1:]
    deadline = time.monotonic() + DEADLINE
    run, jobs = look(run_id)
    what, names = verdict(run, jobs)
    if check:
        print(what, ' '.join(names))
        return 0
    if what != 'retry':
        print(f'Nothing to retry: {what} {" ".join(names)}')
        return 0
    for wait in WAITS:
        print(f'Never given a Mac: {", ".join(names)}. Retrying in {wait // 60} minutes.', flush=True)
        time.sleep(wait)
        # Someone may have re-run it by hand meanwhile; that one wins.
        now, _ = look(run_id)
        if now.get('status') != 'completed' or now.get('run_attempt', 1) != run.get('run_attempt', 1):
            print('Someone has already re-run this build. Leaving it to them.')
            return 0
        call('POST', f'/actions/runs/{run_id}/rerun-failed-jobs')
        done = wait_for(run_id, run.get('run_attempt', 1) + 1, deadline)
        if done is None:
            print('::error title=iPhone build retry::The retried build did not finish in time. Look at it in the Actions tab.')
            return 1
        run, jobs = done
        what, names = verdict(run, jobs)
        if what == 'ok':
            call('POST', f'/actions/workflows/{PUBLIC_LINKS}/dispatches',
                 {'ref': os.environ.get('GITHUB_REF_NAME') or 'main', 'inputs': {'app': 'all'}})
            print('::notice title=iPhone build retry::The retry passed. TestFlight public links started.')
            return 0
        if what == 'leave':
            print(f'::error title=iPhone build retry::The retried build failed for a real reason: {", ".join(names) or run.get("conclusion")}.')
            return 1
    print(f'::error title=iPhone build retry::GitHub still had no Mac for: {", ".join(names)}. Use "Re-run failed jobs" on the build later.')
    return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
