package com.carthing.phoneplayer

/** Requires sustained local idleness and two affirmative server reads. */
internal class IdlePlaybackRecovery {
    private var idleSince: Long? = null
    private var confirmedAt: Long? = null
    private var nextCheckAt = 0L
    private var windowStarted: Long? = null
    private var attempts = 0

    fun observe(now: Long, eligible: Boolean) {
        if (!eligible) {
            idleSince = null
            confirmedAt = null
        } else if (idleSince == null) idleSince = now
    }

    fun shouldCheck(now: Long): Boolean = idleSince?.let { now - it >= 20_000 } == true && now >= nextCheckAt

    fun confirm(now: Long, serverPlaying: Boolean): Boolean {
        if (!shouldCheck(now)) return false
        if (!serverPlaying) {
            confirmedAt = null
            nextCheckAt = now + 30_000
            return false
        }
        val first = confirmedAt
        if (first == null) {
            confirmedAt = now
            nextCheckAt = now + 5_000
            return false
        }
        if (now - first < 5_000) return false
        confirmedAt = null
        val window = windowStarted
        if (window == null || now - window >= 300_000) {
            windowStarted = now
            attempts = 0
        }
        if (attempts >= 2) {
            nextCheckAt = windowStarted!! + 300_000
            return false
        }
        attempts++
        idleSince = now
        nextCheckAt = now + 60_000
        return true
    }

    fun probeFailed(now: Long) {
        confirmedAt = null
        nextCheckAt = now + 15_000
    }
}
