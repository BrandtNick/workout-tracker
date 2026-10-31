# Using Workout Tracker

**Workouts** shows your streak, milestone progress, weekly activity and session history. Choose **Start workout** for strength or cardio, or start from a saved template. Cardio supports walking, running, training bike and conditioning. Log strength and cardio separately; completed sessions on the same calendar date count as one streak day.

**Strength** records individual loads, reps and completion checks. Exercise menus reorder/remove exercises. Completing a set starts the rest timer. Previous-session hints and **Copy previous sets** help repeat your routine. Enter `0 kg` for bodyweight exercises; historical loads that were never recorded stay unknown.

**Drafts** save on the current device while editing. Choose **Save draft** to save to your account and resume on another device. Local drafts are private to the signed-in account and site address. They do not sync automatically or count toward streaks. Account saves require an internet connection and are confirmed only after the server accepts them.

**Templates** are separate reusable plans. Create one from scratch or choose **Save as template** in workout history. Starting a template creates a draft dated now with all sets unchecked. Editing a session never changes its template; editing/deleting a template never rewrites past sessions.

**Progress** shows exercise load history and cardio totals. **Weight** provides range selection, trend/change statistics and a weight chart.

**Settings & streak** sets the calendar timezone. Dates count in that timezone, including daylight saving changes. The current streak remains active through today even if today's workout is still to log. Editing, backfilling or deleting sessions recalculates the streak. To bring an existing streak, enter its count and the last date included. This records a historical interval without inventing workouts.

## Install on your phone

Open the deployed HTTPS address in Chrome or Samsung Internet. Choose **Install app** from the account menu or **Settings & streak → Phone app**. If a browser install prompt is unavailable, the settings page explains its menu option.

An open logger can keep workout edits on the device while offline. Opening or refreshing offline shows a fallback screen; reconnect to access your account and resume its local draft. Private API responses are never cached, and account writes are not queued. This is not full offline synchronization.

Updates wait for **Update app** on a page without editable fields. Another open tab is not forcibly reloaded. PWA caching is enabled in production builds; the development server stays uncached.
