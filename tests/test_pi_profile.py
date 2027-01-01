import contextlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path

sys.dont_write_bytecode = True

PROJECT_ROOT = Path(__file__).resolve().parent.parent
LAUNCHER_PATH = PROJECT_ROOT / "scripts" / "pi-profile"


def load_launcher():
    loader = SourceFileLoader("pi_profile_launcher", str(LAUNCHER_PATH))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


def flag_values(arguments, flag):
    values = []
    index = 0
    while index < len(arguments):
        if arguments[index] == flag and index + 1 < len(arguments):
            values.append(arguments[index + 1])
            index += 2
            continue
        index += 1
    return values


def write_fake_backend(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "#!/bin/sh\n"
        "{\n"
        '  printf "%s\\0" "$0"\n'
        '  for argument in "$@"; do\n'
        '    printf "%s\\0" "$argument"\n'
        "  done\n"
        '} > "$FAKE_BACKEND_OUTPUT"\n',
        encoding="utf-8",
    )
    path.chmod(0o755)


def read_backend_record(path):
    content = path.read_bytes()
    if not content:
        return []
    return [part.decode("utf-8") for part in content.split(b"\0")[:-1]]


class PiProfileTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.home = self.root / "home"
        self.agent_dir = self.home / ".pi" / "agent"
        self.output_path = self.root / "backend-record.bin"
        orchestrator_prompt = "# Оркестратор\n\n## Делегирование\n\nТекст делегирования.\n"
        self.orchestrator_prompt = orchestrator_prompt
        self.write_agent_file(
            "profiles/orchestrator.json",
            json.dumps(
                {
                    "description": "orchestrator",
                    "sessionDir": "sessions/orchestrator",
                    "appendSystemPrompt": orchestrator_prompt,
                    "excludeSkills": [],
                    "extensions": [],
                    "args": [],
                }
            ),
        )
        self.write_assistant_profile()
        self.write_agent_file("APPEND_SYSTEM.md", "Глобальный APPEND.\n")
        for relative, name in [
            ("architecture", "architecture"),
            ("git-ops", "git-ops"),
            ("orchestration", "orchestration"),
            ("harness", "harness"),
            ("tools/decks", "decks"),
            ("tools/web-research", "web-research"),
        ]:
            self.write_agent_file(
                f"skills/{relative}/SKILL.md",
                f"---\nname: {name}\ndescription: {name}\n---\n\n# {name}\n",
            )
        self.write_agent_file("extensions/demo/index.ts", "export default function () {}\n")
        write_fake_backend(self.agent_dir / "bin" / "pi")
        self.module = load_launcher()

    def write_agent_file(self, relative, content, agent_dir=None):
        path = (agent_dir or self.agent_dir) / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def write_assistant_profile(self, extensions=None):
        selected_extensions = extensions or [
            "builtin:codemode",
            "builtin:tool-search",
            "builtin:mcp",
            "extensions/demo",
        ]
        self.write_agent_file(
            "profiles/assistant.json",
            json.dumps(
                {
                    "description": "assistant",
                    "sessionDir": "sessions/assistant",
                    "excludeSkills": ["orchestration", "harness"],
                    "extensions": selected_extensions,
                    "args": ["--no-extensions"],
                }
            ),
        )

    def run_launcher(self, arguments, environment_overrides=None, environment_removals=()):
        environment = os.environ.copy()
        environment["HOME"] = str(self.home)
        environment.pop("PI_AGENT_DIR", None)
        environment.pop("PI_CODING_AGENT_DIR", None)
        environment["PI_AGENT_DIR"] = str(self.agent_dir)
        environment["FAKE_BACKEND_OUTPUT"] = str(self.output_path)
        if environment_overrides:
            environment.update(environment_overrides)
        for key in environment_removals:
            environment.pop(key, None)
        return subprocess.run(
            [str(LAUNCHER_PATH), *arguments],
            capture_output=True,
            text=True,
            env=environment,
        )

    def test_script_is_executable(self):
        self.assertTrue(os.access(LAUNCHER_PATH, os.X_OK))

    def test_default_profile_behaves_as_orchestrator(self):
        default_launch = self.module.build_launch(["-p", "привет"], self.agent_dir, self.home)
        explicit_launch = self.module.build_launch(
            ["--profile", "orchestrator", "-p", "привет"], self.agent_dir, self.home
        )
        self.assertEqual(default_launch, explicit_launch)
        self.assertEqual(default_launch.backend, str(self.agent_dir / "bin" / "pi"))
        arguments = default_launch.arguments
        self.assertEqual(
            flag_values(arguments, "--session-dir"),
            [str(self.agent_dir / "sessions" / "orchestrator")],
        )
        self.assertEqual(
            flag_values(arguments, "--append-system-prompt"),
            ["Глобальный APPEND.\n", self.orchestrator_prompt],
        )
        self.assertNotIn("--no-skills", arguments)
        self.assertNotIn("--no-extensions", arguments)
        self.assertNotIn("-e", arguments)
        self.assertNotIn("--profile", arguments)
        self.assertEqual(arguments[-2:], ["-p", "привет"])

    def test_assistant_expansion(self):
        launch = self.module.build_launch(
            ["--profile=assistant", "сообщение"], self.agent_dir, self.home
        )
        explicit_launch = self.module.build_launch(
            ["--profile", "assistant", "сообщение"], self.agent_dir, self.home
        )
        self.assertEqual(launch, explicit_launch)
        arguments = launch.arguments
        self.assertIn("--no-extensions", arguments)
        self.assertEqual(
            flag_values(arguments, "-e"),
            [
                "builtin:codemode",
                "builtin:tool-search",
                "builtin:mcp",
                str(self.agent_dir / "extensions" / "demo"),
            ],
        )
        self.assertIn("--no-skills", arguments)
        self.assertEqual(
            flag_values(arguments, "--skill"),
            sorted(
                str(self.agent_dir / "skills" / relative)
                for relative in [
                    "architecture",
                    "git-ops",
                    "tools/decks",
                    "tools/web-research",
                ]
            ),
        )
        joined = "\n".join(arguments)
        self.assertNotIn("orchestration", joined)
        self.assertNotIn("harness", joined)
        self.assertEqual(
            flag_values(arguments, "--session-dir"),
            [str(self.agent_dir / "sessions" / "assistant")],
        )
        self.assertEqual(flag_values(arguments, "--append-system-prompt"), [])
        self.assertNotIn("--profile=assistant", arguments)
        self.assertNotIn("--profile", arguments)
        self.assertEqual(arguments[-1], "сообщение")

    def test_session_directory_not_duplicated(self):
        launch = self.module.build_launch(
            ["--session-dir", "/tmp/own-session", "-p", "x"], self.agent_dir, self.home
        )
        arguments = launch.arguments
        self.assertEqual(arguments.count("--session-dir"), 1)
        self.assertEqual(flag_values(arguments, "--session-dir"), ["/tmp/own-session"])
        equals_launch = self.module.build_launch(
            ["--session-dir=/tmp/own-session", "-p", "x"], self.agent_dir, self.home
        )
        equals_arguments = equals_launch.arguments
        self.assertEqual(equals_arguments.count("--session-dir"), 1)
        self.assertEqual(
            flag_values(equals_arguments, "--session-dir"), ["/tmp/own-session"]
        )
        self.assertFalse(
            any(argument.startswith("--session-dir=") for argument in equals_arguments)
        )

    def test_missing_local_extension_is_skipped(self):
        missing = self.agent_dir / "extensions" / "herdr-agent-state.ts"
        self.write_assistant_profile(
            [
                "builtin:codemode",
                "builtin:tool-search",
                "builtin:mcp",
                "extensions/demo",
                "extensions/herdr-agent-state.ts",
            ]
        )
        self.assertFalse(missing.exists())
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            launch = self.module.build_launch(
                ["--profile", "assistant"], self.agent_dir, self.home
            )
        self.assertNotIn(str(missing), launch.arguments)
        self.assertIn("пропущено", stderr.getvalue())
        self.assertEqual(
            flag_values(launch.arguments, "-e"),
            [
                "builtin:codemode",
                "builtin:tool-search",
                "builtin:mcp",
                str(self.agent_dir / "extensions" / "demo"),
            ],
        )
        result = self.run_launcher(["--profile", "assistant", "-p", "x"])
        self.assertEqual(result.returncode, 0, result.stderr)
        record = read_backend_record(self.output_path)
        self.assertNotIn(str(missing), record)
        self.assertEqual(flag_values(record, "-e"), flag_values(launch.arguments, "-e"))

    def test_agent_directory_environment_is_supported_and_exported(self):
        alternate_agent = self.root / "alternate-agent"
        self.write_agent_file(
            "profiles/orchestrator.json",
            json.dumps(
                {
                    "description": "alternate",
                    "sessionDir": "sessions/alternate",
                    "excludeSkills": [],
                    "extensions": [],
                    "args": [],
                }
            ),
            agent_dir=alternate_agent,
        )
        backend = alternate_agent / "bin" / "pi"
        backend.parent.mkdir(parents=True, exist_ok=True)
        backend.write_text(
            "#!/bin/sh\n"
            'printf "%s" "$PI_CODING_AGENT_DIR" > "$FAKE_BACKEND_OUTPUT"\n'
            'printf "%s\\0" "$@" > "$FAKE_BACKEND_ARGUMENTS_OUTPUT"\n',
            encoding="utf-8",
        )
        backend.chmod(0o755)
        arguments_output = self.root / "backend-arguments.bin"
        overrides = {
            "FAKE_BACKEND_ARGUMENTS_OUTPUT": str(arguments_output),
            "PI_AGENT_DIR": str(alternate_agent),
        }
        result = self.run_launcher(["-p", "x"], environment_overrides=overrides)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.output_path.read_text(encoding="utf-8"), str(alternate_agent))
        recorded_arguments = [
            part.decode("utf-8") for part in arguments_output.read_bytes().split(b"\0")[:-1]
        ]
        self.assertEqual(
            flag_values(recorded_arguments, "--session-dir"),
            [str(alternate_agent / "sessions" / "alternate")],
        )
        self.assertEqual(recorded_arguments[-2:], ["-p", "x"])

        self.output_path.unlink()
        arguments_output.unlink()
        native_overrides = {
            "FAKE_BACKEND_ARGUMENTS_OUTPUT": str(arguments_output),
            "PI_CODING_AGENT_DIR": str(alternate_agent),
        }
        native_result = self.run_launcher(
            ["-p", "x"],
            environment_overrides=native_overrides,
            environment_removals=("PI_AGENT_DIR",),
        )
        self.assertEqual(native_result.returncode, 0, native_result.stderr)
        self.assertEqual(self.output_path.read_text(encoding="utf-8"), str(alternate_agent))

    def test_unknown_profile_exits_2_and_lists_available(self):
        result = self.run_launcher(["--profile", "missing", "-p", "x"])
        self.assertEqual(result.returncode, 2)
        self.assertIn("неизвестный профиль", result.stderr)
        self.assertIn("orchestrator", result.stderr)
        self.assertIn("assistant", result.stderr)
        self.assertFalse(self.output_path.exists())
        with self.assertRaises(self.module.ProfileError):
            self.module.build_launch(["--profile", "missing"], self.agent_dir, self.home)

    def test_session_guard_blocks_other_profile_and_allows_fork(self):
        session_path = self.agent_dir / "sessions" / "orchestrator" / "session.jsonl"
        session_path.parent.mkdir(parents=True, exist_ok=True)
        session_path.write_text("{}\n", encoding="utf-8")
        blocked = self.run_launcher(
            ["--profile", "assistant", "--session", str(session_path), "-p", "x"]
        )
        self.assertEqual(blocked.returncode, 2)
        self.assertIn("--fork", blocked.stderr)
        self.assertIn("--profile orchestrator", blocked.stderr)
        self.assertFalse(self.output_path.exists())
        blocked_equals = self.run_launcher(
            ["--profile", "assistant", f"--session={session_path}", "-p", "x"]
        )
        self.assertEqual(blocked_equals.returncode, 2)
        own = self.run_launcher(
            ["--profile", "orchestrator", "--session", str(session_path), "-p", "x"]
        )
        self.assertEqual(own.returncode, 0)
        record = read_backend_record(self.output_path)
        self.assertIn("--append-system-prompt", record)
        self.assertIn(str(session_path), record)
        self.output_path.unlink()
        normalized_own = self.run_launcher(
            ["--profile", "orchestrator", f"--session={session_path}", "-p", "x"]
        )
        self.assertEqual(normalized_own.returncode, 0)
        normalized_record = read_backend_record(self.output_path)
        self.assertEqual(
            flag_values(normalized_record, "--session"), [str(session_path)]
        )
        self.assertFalse(
            any(argument.startswith("--session=") for argument in normalized_record)
        )
        forked = self.run_launcher(
            ["--profile", "assistant", "--fork", str(session_path), "-p", "x"]
        )
        self.assertEqual(forked.returncode, 0)
        fork_record = read_backend_record(self.output_path)
        self.assertIn(str(session_path), fork_record)
        self.assertEqual(fork_record[-2:], ["-p", "x"])

    def test_unsafe_and_backend_selection(self):
        managed = self.run_launcher(["--profile", "assistant", "--unsafe", "-p", "x"])
        self.assertEqual(managed.returncode, 0)
        managed_record = read_backend_record(self.output_path)
        self.assertEqual(managed_record[0], str(self.agent_dir / "bin" / "pi"))
        self.assertNotIn("--unsafe", managed_record[1:])
        self.assertEqual(managed_record[-2:], ["-p", "x"])

        fallback_runner = self.home / "pi-sandbox" / "bin" / "pi-run"
        write_fake_backend(fallback_runner)
        self.output_path.unlink()
        fallback = self.run_launcher(["--profile", "assistant", "--unsafe", "-p", "x"])
        self.assertEqual(fallback.returncode, 0)
        fallback_record = read_backend_record(self.output_path)
        self.assertEqual(fallback_record[0], str(fallback_runner))
        self.assertEqual(fallback_record[1], "--unsafe")
        self.assertEqual(fallback_record.count("--unsafe"), 1)
        self.assertIn("--no-extensions", fallback_record)
        self.assertEqual(fallback_record[-2:], ["-p", "x"])

        self.output_path.unlink()
        without_unsafe = self.run_launcher(["--profile", "assistant", "-p", "x"])
        self.assertEqual(without_unsafe.returncode, 0)
        without_unsafe_record = read_backend_record(self.output_path)
        self.assertEqual(without_unsafe_record[0], str(fallback_runner))
        self.assertEqual(without_unsafe_record[1], "--no-extensions")

        script_runner = self.home / "pi-sandbox" / "scripts" / "pi-run"
        write_fake_backend(script_runner)
        self.output_path.unlink()
        preferred = self.run_launcher(["--profile", "assistant", "--unsafe", "-p", "x"])
        self.assertEqual(preferred.returncode, 0)
        preferred_record = read_backend_record(self.output_path)
        self.assertEqual(preferred_record[0], str(script_runner))
        self.assertEqual(preferred_record[1], "--unsafe")

    def test_arguments_preserved_through_exec(self):
        user_arguments = [
            "-p",
            "текст с пробелами и\nпереносом",
            "--",
            "--profile",
            "assistant",
            "",
        ]
        result = self.run_launcher(["--profile=assistant", *user_arguments])
        self.assertEqual(result.returncode, 0)
        record = read_backend_record(self.output_path)
        self.assertEqual(record[1:][-len(user_arguments) :], user_arguments)
        self.assertNotIn("--profile=assistant", record)
        self.assertIn("--no-extensions", record)

    def test_repository_assets_contract(self):
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            launch = self.module.build_launch(
                ["--profile", "assistant"], PROJECT_ROOT, self.home
            )
        arguments = launch.arguments
        self.assertIn("--no-extensions", arguments)
        tracked_extensions = [
            "builtin:codemode",
            "builtin:tool-search",
            "builtin:mcp",
            str(PROJECT_ROOT / "extensions" / "prompt-shaping"),
            str(PROJECT_ROOT / "extensions" / "compact-tool-results"),
            str(PROJECT_ROOT / "extensions" / "usage-quota"),
        ]
        herdr_extension = str(PROJECT_ROOT / "extensions" / "herdr-agent-state.ts")
        expected_extensions = list(tracked_extensions)
        if Path(herdr_extension).exists():
            expected_extensions.append(herdr_extension)
        self.assertEqual(flag_values(arguments, "-e"), expected_extensions)
        for extension in tracked_extensions:
            if not extension.startswith("builtin:"):
                self.assertTrue(Path(extension).exists(), extension)
        self.assertNotIn(
            str(PROJECT_ROOT / "extensions" / "pi-subagents-override"), arguments
        )
        expected_skills = sorted(
            str(PROJECT_ROOT / "skills" / relative)
            for relative in [
                "architecture",
                "design",
                "documents",
                "file",
                "git-ops",
                "planning",
                "prose",
                "talks",
                "tools/decks",
                "tools/web-research",
            ]
        )
        self.assertEqual(flag_values(arguments, "--skill"), expected_skills)
        for skill_path in expected_skills:
            self.assertTrue(Path(skill_path).exists(), skill_path)
        self.assertEqual(flag_values(arguments, "--append-system-prompt"), [])
        self.assertEqual(
            flag_values(arguments, "--session-dir"),
            [str(PROJECT_ROOT / "sessions" / "assistant")],
        )

        orchestrator = self.module.build_launch([], PROJECT_ROOT, self.home)
        orchestrator_arguments = orchestrator.arguments
        self.assertEqual(
            flag_values(orchestrator_arguments, "--session-dir"),
            [str(PROJECT_ROOT / "sessions" / "orchestrator")],
        )
        append_values = flag_values(orchestrator_arguments, "--append-system-prompt")
        self.assertEqual(len(append_values), 2)
        self.assertTrue(append_values[0].startswith("# Граница инструкций"))
        self.assertIn("## Делегирование", append_values[1])
        self.assertNotIn("--no-skills", orchestrator_arguments)
        self.assertNotIn("--no-extensions", orchestrator_arguments)
        self.assertNotIn("-e", orchestrator_arguments)

        common_agents = (PROJECT_ROOT / "AGENTS.md").read_text(encoding="utf-8")
        self.assertIn("## Как работать", common_agents)
        self.assertIn("## Артефакты", common_agents)
        self.assertNotIn("Main", common_agents)
        self.assertNotIn("Делегирование", common_agents)
        self.assertNotIn("субагент", common_agents.lower())
        orchestrator_profile = json.loads(
            (PROJECT_ROOT / "profiles" / "orchestrator.json").read_text(encoding="utf-8")
        )
        inline_prompt = orchestrator_profile["appendSystemPrompt"]
        self.assertIsInstance(inline_prompt, str)
        self.assertIn("# Оркестратор", inline_prompt)
        self.assertIn("## Делегирование", inline_prompt)
        self.assertIn("риск (контракты, деньги, безопасность", inline_prompt)
        self.assertEqual(append_values[1], inline_prompt)
        self.assertFalse((PROJECT_ROOT / "profiles" / "orchestrator").exists())
        append_file = (PROJECT_ROOT / "APPEND_SYSTEM.md").read_text(encoding="utf-8")
        self.assertNotIn("субагенту", append_file)
        self.assertNotIn("строка таска", append_file)
        planning = " ".join(
            (PROJECT_ROOT / "skills" / "planning" / "SKILL.md")
            .read_text(encoding="utf-8")
            .split()
        )
        self.assertNotIn("скилл оркестрации", planning)
        self.assertNotIn("субагент", planning.lower())
        self.assertIn("не бюджет запусков исполнителей", planning)
        git_ops = " ".join(
            (PROJECT_ROOT / "skills" / "git-ops" / "SKILL.md")
            .read_text(encoding="utf-8")
            .split()
        )
        self.assertNotIn("оркестратор", git_ops)
        self.assertNotIn("субагент", git_ops.lower())
        self.assertIn("Git-операции выполняет один пишущий агент сессии", git_ops)
        self.assertNotIn("Побочные операции в репозитории", git_ops)


if __name__ == "__main__":
    unittest.main()
