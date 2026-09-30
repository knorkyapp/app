import {computed, ref, toRef, watch} from "vue";
import {useEventEmitter} from "@/composables/scoreboard/useEventEmitter";

/**
 * Returns the current time, synchronized with server time if available.
 * Uses window.getTimestamp() which accounts for client/server clock offset.
 * Falls back to Date.now() if server sync is unavailable.
 */
export function getTimestamp() {
    return typeof window.getSyncedDateNow === 'function'
        ? window.getSyncedDateNow()
        : Date.now();
}

/**
 * The timer composable provides a timer that can be started, paused, reset and changed in duration.
 *
 * The state:
 * "idle" (reset) - the timer is not running and the duration is set to the initial value
 * "running" - the timer is running
 * "paused" - the timer is paused
 * "ended" (expired) - the timer has reached the end
 *
 * @param state ref to state
 * @param config ref to config. This timer config that will by synced e.g. with backend.
 * @param config.max_total_time the absolute max time a timer can reach
 * @param config.adjust_total_time if set to true, and the time is running down, it is possible to adjust the duration above the start time (totalTime)
 * @param localConfig ref to local config. This is local config and it is not persisted.
 * @param localConfig.format the format of displayLocalDuration
 * @param localConfig.resetTimeFormat the format of displayResetTime
 * @param updateState function to commit state
 * @param updateConfig function to update config
 * @param timestamp function return the unix timestamp
 * @returns {{startTimer: startTimer, pauseTimer: pauseTimer, resetTimer: resetTimer, changeDuration: changeDuration, displayElapsed: ComputedRef<string>}}
 */
export const useTimer = ({
    state,
    config,

    localConfig,
}, {updateState, updateConfig} = {}, timestamp = getTimestamp) => {
    let animRequestId;
    config = toRef(config || {});
    localConfig = toRef(localConfig || {});

    const emitter = useEventEmitter();

    const format = computed({ get: () => config?.value?.format ?? 'mm:ss', set: (value) => commitConfig({format: value}) });
    const localFormat = computed(() => localConfig.value.format ?? 'mm:ss');
    const titleText = computed({ get: () => config?.value?.title_text ?? '', set: (value) => commitConfig({title_text: value}) });
    const endMessage = computed({ get: () => config?.value?.end_message, set: (value) => commitConfig({end_message:value}) });

    const countsUp = toRef(() => state.value.counts_up);
    const paused = toRef(() => state.value.paused);
    const startTime = computed(() => toMillis(state.value.start_time));

    // Counts Down: start from the totalTime and count down to 0
    // Counts Up: start from 0 and count up to the totalTime
    const totalTime = computed(() => parseInt(state.value?.total_time ?? 15 * 60 * 1000, 10));
    const totalTimeBreakdown = computed(() => millisecondsToTimeBreakdown(totalTime.value));
    const displayTotalTime = computed(() => formatTimeBreakdown(totalTimeBreakdown.value, strToFormat('hh:mm:ss')));

    const resetTime = computed(() => parseInt(state.value?.reset_time ?? 15 * 60 * 1000, 10));
    const resetTimeBreakdown = computed(() => millisecondsToTimeBreakdown(resetTime.value));
    const displayResetTime = computed(() => formatTimeBreakdown(resetTimeBreakdown.value, strToFormat(localConfig.value.resetTimeFormat ?? 'hh:mm:ss')));

    // The actual time you see on the screen
    // Calculate actual duration on initialization to avoid "ended" event firing on page load
    const duration = ref(
        state.value.start_time && state.value.duration && !state.value.paused
            ? calcDuration(toMillis(state.value.start_time), state.value.duration, state.value.counts_up)
            : state.value.duration
    );
    const durationBreakdown = computed(() => millisecondsToTimeBreakdown(duration.value));
    const displayDuration = computed(() => formatTimeBreakdown(durationBreakdown.value, strToFormat(format.value)));
    const displayLocalDuration = computed(() => formatTimeBreakdown(durationBreakdown.value, strToFormat(localFormat.value)));

    /**
     * Represents the current status of the timer.
     * Can be one of:
     * - 'idle': Timer is reset and not running
     * - 'running': Timer is currently running
     * - 'paused': Timer is paused
     * - 'ended': Timer has reached the end
     * @type {ComputedRef<string>}
     */
    const status = computed(() => {
        if (state.value.paused) {
            return 'paused';
        } else if (
            // running down and reached 0
            (!countsUp.value && duration.value === 0 && startTime.value) ||
            // running up and reached max
            (countsUp.value && duration.value >= totalTime.value && startTime.value)) {
              return 'ended';
        } else if (countsUp.value && duration.value === 0 && startTime.value > getTimestamp()) {
            return 'running';
        } else if (startTime.value && duration.value) {
            return 'running';
        }

        return 'idle';
    });

    const timerRunning = computed(() => status.value === 'running');
    const timerScheduled = computed(() => {
        if (!timerRunning.value) {
            return false;
        }

        return startTime.value > getTimestamp()
    });

    const progress = computed(() => {
        if (duration.value === 0) {
            return countsUp.value ? 0 : 100;
        }

        const percentages = (totalTime.value - duration.value) * 100 / totalTime.value;
        if (countsUp.value) {
            return Math.min((100 - percentages).toFixed(2), 100);
        }

        return Math.max(percentages.toFixed(2), 0);
    })

    // -- Functions --
    async function commitState(newState, eventName, eventData={}) {
        newState = {
            ...state.value,
            ...newState
        }

        // assert to keep the state valid
        if (isNaN(newState.duration) || newState.duration < 0 ||
            isNaN(newState.total_time) || newState.total_time < 0 ||
            (newState.start_time !== null && isNaN(newState.start_time)) ||
            typeof newState.counts_up !== 'boolean') {
            throw new Error('Invalid timer state');
        }

        // Update the local state to show the changes immediately
        duration.value = newState.duration

        emitter.emit(eventName, {...newState}, {...state.value}, eventData)

        return typeof updateState === 'function' ? updateState(newState)
            : newState;
    }

    async function commitConfig(newConfig) {
        newConfig = {
            ...config.value,
            ...newConfig
        }

        return typeof updateConfig === 'function' ? updateConfig(newConfig) : newConfig;
    }

    function timerAnimationFrame() {
        const newDuration = calcDuration(startTime.value, state.value.duration, countsUp.value);

        if (countsUp.value && newDuration >= totalTime.value) {
            duration.value = totalTime.value;
            stopTimerAnimation();
        } else if (!countsUp.value && newDuration <= 0) {
            duration.value = 0;
            stopTimerAnimation()
        } else {
            duration.value = newDuration;
            animRequestId = requestAnimationFrame(timerAnimationFrame);
            return animRequestId;
        }
    }

    /**
     * Start the timer.
     * @param startTime function to get the start time
     */
    function startTimer(startTime = timestamp) {
        // If the timer is "ended" we need to set the duration to resetTime
        // otherwise the duration can be falsy be the calc duration from pauseTimer
        if (status.value === 'ended') {
            return commitState({
                start_time: startTime(),
                duration: resetTime.value,
                paused: 0
            }, 'startTimer');
        }

        return commitState({
            start_time: startTime(),
            paused: 0
        }, 'startTimer');
    }

    function pauseTimer(durationCallback) {
        // Not started or ended - do need to be paused
        if (state.paused || !startTime.value || status.value === 'ended') {
            return;
        }

        // We will not use duration.value since it can be outdated
        const lastDuration = calcDuration(startTime.value, state.value.duration, countsUp.value);

        const durationValue = typeof durationCallback === 'function' ? durationCallback(lastDuration) : lastDuration;
        return commitState({
            paused: getTimestamp(), // store the paused time - so we can calculate how long it was paused
            start_time: null, // this will trigger stopTimerAnimation();
            duration: durationValue
        }, 'pauseTimer');
    }

    function toggleTimer() {
        if (status.value === 'running') {
            return pauseTimer();
        } else {
            return startTimer();
        }
    }

    /**
     * Resets the timer.
     * @param resetDuration the target duration in ms. If it's not defined and
     * the timer goes up it will be 0. If the timer goes down it will be the reset time.
     * @param startTime per default the start time is "null" so the timer is not started.
     * Pass getTimestamp() to start the timer
     * @returns {Promise<*>}
     */
    function resetTimer(resetDuration, startTime = null) {
        const newDuration = typeof resetDuration === 'number' ? resetDuration : resetTime.value;

        return commitState({
            start_time: startTime,
            duration: newDuration,
            total_time: countsUp.value ? totalTime.value : resetTime.value,
            paused: 0,
        }, 'resetTimer')
    }

    /**
     * Calls "resetTimer" and set the "startTime" to getTimestamp() if the timer is running.
     */
    function resetAndContinueTimer(resetDuration, nowFn = getTimestamp) {
        return resetTimer(resetDuration, timerRunning.value ? nowFn() : null)
    }

    /**
     * Seats the timer at a specific range without starting it.
     * Sets duration and reset_time to startMs, total_time to endMs, and clears start_time.
     * Use when transitioning to a new period or resetting to a known time range.
     */
    function seatTimer(startMs, endMs) {
        return commitState({
            duration: startMs,
            total_time: endMs,
            reset_time: startMs,
            start_time: null,
            paused: 0,
        }, 'seatTimer')
    }

    function stopTimerAnimation() {
        if (animRequestId) {
            cancelAnimationFrame(animRequestId);
            animRequestId = null;
        }
    }

    function startTimerAnimation() {
        if (!animRequestId) {
            animRequestId = requestAnimationFrame(timerAnimationFrame);
        }
    }

    /**
     * This function will handle the duration change and also the total time if the timer is idle and counts down.
     */
    async function handleDurationChange(milliseconds, replace = false) {
        milliseconds = parseInt(milliseconds, 10);
        const isIdle = status.value === 'idle';
        let newDuration = replace ? milliseconds : duration.value + milliseconds;
        // Total time for down can be adjusted when the timer is idle or "adjust_total_time" flag ist set.
        const adjustableTotalTime = !countsUp.value && (isIdle || config.value.adjust_total_time);
        if (newDuration < 0) {
            newDuration = 0;
        } else if ((!adjustableTotalTime || countsUp.value) && newDuration > totalTime.value) {
            newDuration = totalTime.value;
        } else if (newDuration > config.value.max_total_time) {
            newDuration = config.value.max_total_time;
        }

        if (newDuration === duration.value) {
            // Nothing changed
            return true;
        }

        const newState = {
            duration: newDuration
        };

        // Important: Timer counts down - we also need to change the total if time is increased.
        // This is only allowed when timer is idle or the "adjust_total_time" flag is enabled.
        if (adjustableTotalTime && newDuration > totalTime.value) {
            newState.total_time = newDuration;
        }

        // "idle" or "ended" state - replace the start_time so it doesn't start automatically
        if (isIdle || status.value === 'ended') {
            newState.start_time = null;
        } else if (!state.value.paused) {
            newState.start_time = timestamp()
        }

        await commitState(newState, 'handleDurationChange', {milliseconds});

        return true;
    }

    /**
     * Helper function to set the totalTime to provided ms.
     * @param milliseconds the ms
     */
    function setDuration(milliseconds) {
        return handleDurationChange(milliseconds, true /* set */);
    }

    /**
     * Helper function to adjust the totalTime.
     * Add hour: adjustDuration(1, 'h')
     * Delete hour: adjustDuration(-1, 'h')
     *
     * @param value the value
     * @param unit h, m, s, ms
     * @param replace if true will replace the timer to specified value
     */
    function adjustDuration(value, unit = 'ms', replace = false) {
        return handleDurationChange(valueToMillis(value, unit), replace);
    }

    // -- Total Time --
    /**
     * This function will handle the total time change.
     * @param milliseconds the milliseconds
     * @param replace if true will replace the timer to specified value
     * @returns {boolean} returns true if the time was changed
     */
    async function handleTotalTimeChange(milliseconds, replace = false) {
        // Allow from idle or ended; block while running/paused to avoid a
        // disorienting mid-game cap change.
        if (status.value !== 'idle' && status.value !== 'ended') {
            return false;
        }

        milliseconds = parseInt(milliseconds, 10);
        let newTime = replace ? milliseconds : state.value.total_time + milliseconds;

        if (newTime <= 0) {
            return false;
        } else if (newTime > config.value.max_total_time) {
            newTime = config.value.max_total_time;
        }

        if (newTime === state.value.total_time) {
            return true;
        }

        const newState = {
            total_time: newTime
        };

        if (!countsUp.value) {
            newState.duration = newTime;
        } else {
            // For count-up timers, keep the current duration (elapsed time)
            // but ensure it doesn't exceed the new total time
            newState.duration = Math.min(state.value.duration, newTime);
        }

        await commitState(newState, 'handleTotalTimeChange');

        return true;
    }

    function setTotalTime(milliseconds) {
        return handleTotalTimeChange(milliseconds, true /* replace */);
    }

    function adjustTotalTime(value, unit = 'ms', replace = false) {
        return handleTotalTimeChange(valueToMillis(value, unit), replace);
    }

    // -- Reset Time --
    /**
     * This function will handle the reset time change.
     * @param milliseconds the milliseconds
     * @param replace if true will replace the timer to specified value
     * @returns {boolean} returns true if the time was changed
     */
    async function handleResetTimeChange(milliseconds, replace = false) {
        milliseconds = parseInt(milliseconds, 10);
        let newTime = replace ? milliseconds : state.value.reset_time + milliseconds;

        if (newTime <= 0 && !state.value.counts_up) {
            return false;
        } else if (newTime > (config.value.max_total_time ?? Infinity)) {
            newTime = config.value.max_total_time;
        }

        const newState = {
            reset_time: newTime
        };

        await commitState(newState, 'handleResetTimeChange');

        return true;
    }

    function setResetTime(milliseconds) {
        return handleResetTimeChange(milliseconds, true /* replace */);
    }

    function adjustResetTime(value, unit = 'ms', replace = false) {
        return handleResetTimeChange(valueToMillis(value, unit), replace);
    }

    /**
     * Change the direction of the timer. If the parameter "up" is set to
     * true or false this value will be used otherwise it will toggle the direction.
     * If the timer reached "ended" state, it will not be started automatically.
     *
     * @param upOrDown if set to true, the timer will count up, otherwise it will count down
     * @param continueTimer if set to true, continue the timer
     */
    async function changeDirection(upOrDown, continueTimer= false) {
        const dirUp = typeof upOrDown === 'boolean' ? upOrDown : !countsUp.value;

        // Change the direction immediately and tick up or down
        // If the timer is not started it will be started
        if (continueTimer) {
            const lastDuration = calcDuration(startTime.value || timestamp(), state.value.duration, countsUp.value);
            await commitState({
                duration: lastDuration,
                counts_up: dirUp,
                start_time: timestamp(),
                reset_time: dirUp ? 0 : totalTime.value,
                paused: 0
            }, 'changeDirection');
            return
        }

        // duration must match the new reset_time anchor (0 for up, totalTime for
        // down) — otherwise a count-up→count-down toggle leaves duration at 0
        // (the count-up reset_time anchor) and the countdown reads 00:00.
        const newReset = dirUp ? 0 : totalTime.value;
        await commitState({
            counts_up: dirUp,
            duration: newReset,
            start_time: null,
            reset_time: newReset,
            paused: 0
        }, 'changeDirection');
    }

    /**
     * Adjusts the direction to upward orientation asynchronously.
     *
     * @return {Promise<void>} A Promise that resolves when the direction has been changed to upward.
     */
    async function goUp(continueTimer= false) {
        await changeDirection(true, continueTimer);
    }

    /**
     * Changes the direction to down by invoking the changeDirection function with a value of false.
     *
     * @return {Promise<void>} A promise that resolves when the direction is changed to down.
     */
    async function goDown(continueTimer= false) {
        await changeDirection(false, continueTimer);
    }

    // -- Watchers -- very important, otherwise the timer will not be started
    watch([startTime, paused], ([started, isPaused]) => {
        if (started && !isPaused) {
            startTimerAnimation();
        } else if (!started) {
            stopTimerAnimation();
        }
    }, {immediate: true})

    // This is required to keep sync with multiple clients (browser tabs)!
    watch(() => state.value.duration, (newDuration) => {
        duration.value = newDuration
    })

    watch(() => status.value, async (next, prev) => {
        if (next === 'ended' && prev === 'running') {
            emitter.emit('timerEnded')
        }
    })

    /**
     * Remove exported members with caution. Sometimes they are used but IDE does not recognize them.
     */
    return {
        startTimer,
        pauseTimer,
        toggleTimer, // Toggle between start and pause
        resetTimer,
        resetAndContinueTimer,
        seatTimer,
        changeDirection, // change the direction of the timer (up or down)
        goUp, // Shortcut to set the timer direction up
        goDown, // Shortcut to set the timer direction down

        countsUp, // true or false
        format, // the format of the timer
        titleText, // the title text above the time
        endMessage, // end message when the timer reaches the end

        status, // "idle", "running", "paused" or "ended"
        timerRunning, // true if the timer is running (shortcut for status === 'running')
        timerScheduled, // true if the timer is running and start date is in the future
        startTime, // the time when the timer was started
        progress, // percentage of the progress

        // -- Duration
        duration, // duration in milliseconds
        displayDuration, // formatted time like 01:23:45 based on the format
        displayLocalDuration, // local formatted time like 01:23:45 based on the localFormat
        durationBreakdown, // { hours, minutes, seconds, milliseconds, totalMinutes }
        adjustDuration, // adjust the duration by value and unit like adjustDuration(1, 'h')
        setDuration,    // set the duration

        // -- Total Time
        totalTime, // the total time in milliseconds (max time)
        displayTotalTime, // formatted max totalTime like 01:23:45
        totalTimeBreakdown, // { hours, minutes, seconds, milliseconds, totalMinutes }
        adjustTotalTime, // adjust the max totalTime by value and unit like adjustMaxDuration(1, 'h')
        setTotalTime, // set the totalTime

        // -- Reset Time
        resetTime,
        resetTimeBreakdown,
        displayResetTime,
        adjustResetTime,
        setResetTime,

        // -- Constants
        formats: Object.freeze(
            ['hh:mm', 'hh:mm:ss', 'hh:mm:ss.ms', 'mm:ss', 'mm:ss.ms', 'ss',
                'ss.ms', 'ss.S', 'ss.SS']),

        // -- Commit functions
        commitState, // merge the state with the current state and commit it
        commitConfig, // merge the config with the current config and commit it

        // -- re-export
        timerState: state, // the timer state
        timerConfig: config, // the timer configuration
        localConfig, // the local configuration - this will not be saved on server

        updateState,  // the actual callback function to update the state
        updateConfig, // the actual callback function to update the config

        // -- event listener
        on: emitter.on,
        once: emitter.once,
        off: emitter.off,
    }
}

export function calcDuration(startTime, duration, countsUp = false, speed = 1) {
    if (typeof startTime !== 'number' || typeof duration !== 'number') {
        return 0;
    }
    const now = getTimestamp();
    if (countsUp) {
        return Math.max(0, duration + (Math.max(startTime, now) - startTime) * speed);
    }

    const elapsed = Math.max(startTime, now) - startTime;
    const remaining = Math.max(0, duration - elapsed);
    return Math.ceil(remaining);
}

export function millisecondsToTimeBreakdown(ms) {
    const totalMilliseconds = ms;
    const hours = Math.floor(ms / 3600000); // 1 hour = 3600000 ms
    ms %= 3600000;

    const minutes = Math.floor(ms / 60000); // 1 minute = 60000 ms
    ms %= 60000;

    const seconds = Math.floor(ms / 1000); // 1 second = 1000 ms
    const milliseconds = ms % 1000;

    const totalMinutes = hours * 60 + minutes; // Calculate total minutes
    const totalSeconds = totalMinutes * 60 + seconds; // Calculate total seconds

    return {
        hours,
        minutes,
        seconds,
        milliseconds,
        totalMinutes,
        totalSeconds,
        totalMilliseconds
    };
}

const pad = (num, size) => num.toString().padStart(size, '0');

/**
 * Helper function for formatting seconds as padded mins and seconds (e.g. 01:23)
 * @param timeBreakdown milliseconds
 * @param formatConfig the configuration object
 * @param formatConfig.showMilliseconds {boolean|number} the configuration object
 * @param formatConfig.blink if true the ":" will blink
 * @returns {string}
 */
export function formatTimeBreakdown(timeBreakdown, formatConfig = {}) {
    const {
        showHours = false,
        showMilliseconds = false,
        showMinutes = true,
        showSeconds = true,
        blink = true,
        hoursPad = 2,
        minutesPad = 2,
        secondsPad = 2
    } = formatConfig || {};
    const {
        hours,
        minutes,
        seconds,
        milliseconds,
        totalMinutes,
        totalSeconds,
        totalMilliseconds
    } = timeBreakdown;

    const msPad = typeof showMilliseconds === 'number' ? showMilliseconds : 3;
    // SSS - 3 digits - default 1.234
    // SS  - 2 digits - 10      1.23
    // S   - 1 digit  - 100     1.2
    const msFractions =  msPad === 1 ? 100 : msPad === 2 ? 10 : 1;
    const ms =  pad(Math.floor(milliseconds / msFractions), msPad);
    const msStr = showSeconds && showMilliseconds ? '.' + ms : '';

    if (!showMinutes) {
        return pad(totalSeconds, secondsPad) + msStr;
    }

    // show only the seconds if it's less than 1 minute
    if (!showSeconds && totalMilliseconds < 60 * 1000) {
        return seconds;
    }

    // Blink the colon if the seconds are not shown 
    const colon = !showSeconds && blink ? milliseconds <= 500 ? ':' : ' ' : ':'
    const hoursStr = showHours ? pad(hours, hoursPad) + colon : '';

    const minutesStr = showMinutes ? pad(showHours ? minutes : totalMinutes, minutesPad) : ''
    const secondsStr = showSeconds ? ':' + pad(seconds, secondsPad) : '';

    return hoursStr + minutesStr + secondsStr + msStr;
}

/**
 * This function converts a Firestore Timestamp to milliseconds.
 * We are using serverTimestamp() to set the timestamp from firestore instead of the client.
 * The serverTimestamp() function returns a placeholder that will be replaced with
 * {seconds: number, nanoseconds: number}. We than convert it to milliseconds.
 *
 * @param timestamp serverTimestamp() or Date.now()
 * @returns {number|null}
 */
export function toMillis(timestamp) {
    // null value is allowed
    if (timestamp == null) {
        return null;
    }
    return typeof timestamp === 'number' ? timestamp : 1e3 * timestamp.seconds + timestamp.nanoseconds / 1e6;
}

export function valueToMillis(value, unit) {
    value = typeof value === 'number' ? value : 0;
    unit = typeof unit === 'string' && unit ? unit : 'ms';

    switch (unit) {
        case 'h': // Adjust hours
            value *= 3600000; // 1 hour = 3600000 ms
            break;
        case 'm': // Adjust minutes
        case 'minutes':
            value *= 60000; // 1 minute = 60000 ms
            break;
        case 's': // Adjust seconds
        case 'seconds':
            value *= 1000; // 1 second = 1000 ms
            break;
        case 'ms': // Adjust milliseconds
        case 'milliseconds':
        default:
            break;
    }

    return value;
}

export function strToFormat(format = 'mm:ss') {
    switch (format) {
        case 'hh:mm':
            return {
                showHours: true,
                showMilliseconds: false,
                showSeconds: false
            };
        case 'hh:mm:ss':
            return {showHours: true, showMilliseconds: false};
        case 'hh:mm:ss.ms':
        case 'hh:mm:ss.SSS':
            return {showHours: true, showMilliseconds: true};
        case 's':
            return {
                showHours: false,
                showMinutes: false,
                showMilliseconds: false,
                secondsPad: 1, // 1 digit
            };
        case 'ss':
            return {
                showHours: false,
                showMinutes: false,
                showMilliseconds: false
            };
        case 'ss.ms':
        case 'ss.SSS':
            return {
                showHours: false,
                showMinutes: false,
                showMilliseconds: true
            };
        case 's.S': // One fraction of a second
            return {
                showHours: false,
                showMinutes: false,
                showMilliseconds: 1,
                secondsPad: 1 // 1 digit
            };
        case 'ss.S': // One fraction of a second
            return {
                showHours: false,
                showMinutes: false,
                showMilliseconds: 1
            };
        case 'ss.SS': // Two fractions of a second
            return {
                showHours: false,
                showMinutes: false,
                showMilliseconds: 2
            };
        case 'mm:ss.ms':
        case 'mm:ss.SSS':
            return {
                showHours: false,
                showMinutes: true,
                showMilliseconds: true
            };
        case 'mm:ss.S':
            return {
                showHours: false,
                showMinutes: true,
                showMilliseconds: 1
            };
        case 'mm:ss.SS':
            return {
                showHours: false,
                showMinutes: true,
                showMilliseconds: 2
            };
        case 'm:ss': // This will minutes like 9:10 without leading zero
            return {
                showHours: false,
                showMilliseconds: false,
                minutesPad: 1, // 1 digit
            };
        case 'mm:ss': // This will show total minutes like 120:00 (with leading Zero)
        default:
            return {showHours: false, showMilliseconds: false};
    }
}

/**
 * Same as in sports.py - but in JS
 */
export function timerState(state = {}) {
    const {
        duration = 15 * 60 * 1000, // default 15 minutes
        total_time = duration,
        reset_time = duration,
        counts_up = false,
        start_time = null,
        paused = 0
    } = state;

    return {
        total_time, // down: start timer here; up: end timer here
        reset_time, // down: set this time on reset click; up: this is set to 0
        duration,   // elapsed/remaining time in milliseconds
        start_time, // Unix timestamp
        counts_up,  // Up or down
        paused,     // 0 or Unix timestamp when paused
    }
}