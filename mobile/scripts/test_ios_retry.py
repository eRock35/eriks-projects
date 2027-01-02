#!/usr/bin/env python3
"""Tests for ios_retry.py. GitHub is faked; no time passes. Stdlib only."""
import contextlib
import io
import pathlib
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import ios_retry  # noqa: E402


def job(name, conclusion='success', started=True):
    return {'name': name, 'conclusion': conclusion,
            'runner_name': 'GitHub Actions 1' if started else '',
            'steps': [{'name': 'x'}] if started else []}


STUCK = [job('plan'), job('trip', 'cancelled', False), job('flight')]
GOOD = [job('plan'), job('trip'), job('flight')]
REAL = [job('plan'), job('trip', 'failure'), job('flight')]


class Fake:
    """`attempts` is one (conclusion, jobs) per attempt of the run."""

    def __init__(self, *attempts, by_hand=False):
        self.attempts, self.n, self.posts, self.slept = attempts, 1, [], 0
        self.by_hand = by_hand

    def sleep(self, s):
        self.slept += s
        if self.by_hand:
            self.n = 2

    def call(self, method, path, body=None):
        if method == 'POST':
            self.posts.append((path, body))
            if path.endswith('/rerun-failed-jobs'):
                self.n += 1
            return {}
        conclusion, jobs = self.attempts[self.n - 1]
        if '/jobs' in path:
            return {'jobs': jobs}
        return {'status': 'completed', 'conclusion': conclusion, 'run_attempt': self.n}

    def run(self, *args):
        out = io.StringIO()
        with mock.patch.object(ios_retry, 'call', self.call), \
             mock.patch.object(ios_retry.time, 'sleep', self.sleep), \
             mock.patch.object(ios_retry.time, 'monotonic', lambda: self.slept), \
             contextlib.redirect_stdout(out):
            code = ios_retry.main(['7', *args])
        self.out = out.getvalue()
        return code

    def paths(self):
        return [p.rsplit('/', 1)[1] for p, _ in self.posts]


class Retry(unittest.TestCase):
    def test_passes_on_the_first_retry_then_opens_the_links(self):
        f = Fake(('failure', STUCK), ('success', GOOD))
        self.assertEqual(f.run(), 0)
        self.assertEqual(f.paths(), ['rerun-failed-jobs', 'dispatches'])
        self.assertEqual(f.posts[1][1]['inputs'], {'app': 'all'})

    def test_passes_on_the_second(self):
        f = Fake(('failure', STUCK), ('failure', STUCK), ('success', GOOD))
        self.assertEqual(f.run(), 0)
        self.assertEqual(f.paths(), ['rerun-failed-jobs'] * 2 + ['dispatches'])

    def test_gives_up_after_two_and_says_so(self):
        f = Fake(*[('failure', STUCK)] * 3)
        self.assertEqual(f.run(), 1)
        self.assertEqual(f.paths(), ['rerun-failed-jobs'] * 2)
        self.assertIn('no Mac for: trip', f.out)

    def test_a_real_failure_is_left_alone(self):
        for jobs in (REAL, STUCK + [job('hoadesk', 'failure')], []):
            f = Fake(('failure', jobs))
            self.assertEqual(f.run(), 0)
            self.assertEqual(f.posts, [])

    def test_a_retry_that_really_fails_stops(self):
        f = Fake(('failure', STUCK), ('failure', REAL))
        self.assertEqual(f.run(), 1)
        self.assertEqual(f.paths(), ['rerun-failed-jobs'])

    def test_a_run_cancelled_by_hand_is_left_alone(self):
        f = Fake(('cancelled', STUCK))
        self.assertEqual(f.run(), 0)
        self.assertEqual(f.posts, [])

    def test_a_run_restarted_by_hand_meanwhile_is_left_alone(self):
        f = Fake(('failure', STUCK), ('failure', STUCK), by_hand=True)
        self.assertEqual(f.run(), 0)
        self.assertEqual(f.posts, [])

    def test_check_changes_nothing(self):
        f = Fake(('failure', STUCK))
        self.assertEqual(f.run('--check'), 0)
        self.assertEqual((f.out.strip(), f.posts, f.slept), ('retry trip', [], 0))


if __name__ == '__main__':
    unittest.main()
