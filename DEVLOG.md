# Development Log

## 2026-12-02 — Desktop ORBS final operational implementation (v3)

Against base aa6d484, with the Orbot runtime changes of the same date. The integration branch is reviewable and
is not a production deployment.

- Diagnostics layout preserved; the diagnostic chat can be detached into a native movable, resizable,
  always-on-top window (same session) and reattached.
- Live test stream shows every stage and outcome category; telemetry covers the echo decision, evidence journal,
  governance, SKG learning, research, MORB fleet, VIV, VIV Communications and desktop perception; time per
  instruction joins the step and repeat limits.
- Tools & Permissions and Diagnostics change the same saved setting and show the measured connection state.
- Expression Mixer on Appearance & Motion (movement, expression, voice; save and reset).
- Statistics shows only measured values; Live Test uses real runtime sessions only; no saved setting is reported
  as a passed test; a live conversation is not stamped with the current time.
- Learning page: seed-file import with drag-and-drop, review and explicit authorization.
- Camera & Sensors is the operator surface for Orbot-owned OBSBOT controls, status and CALI permissions; it does
  not create a second hardware authority.
- Verification on the isolated integration worktree: backend suite 48 passed with 22 subtests; frontend Vite
  production build passed; Dock Rust cargo check passed. The 12 Learning & Development routes remain owner-
  authenticated through the existing router/security boundary.

## Future Dock Station window refinements

- The current placement of the controls is working well; preserve it.
- Several other Dock Station windows and panels still need clearer layout and visual definition. Refine them in a future UI pass, reviewing each window individually with the owner.
- No additional layout changes were made as part of this note.
