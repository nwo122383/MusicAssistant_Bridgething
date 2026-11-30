package com.carthing.phoneplayer

import org.junit.Assert.*
import org.junit.Test

class IdlePlaybackRecoveryTest {
    @Test fun initialIdleRequiresTwentySecondsAndTwoSeparatedReads() {
        val policy = IdlePlaybackRecovery()
        policy.observe(0, true)
        assertFalse(policy.shouldCheck(19_999))
        assertFalse(policy.confirm(20_000, true))
        assertFalse(policy.confirm(24_999, true))
        assertTrue(policy.confirm(25_000, true))
    }

    @Test fun pausedMissingOrForeignPlayerNeverTriggersRecovery() {
        val policy = IdlePlaybackRecovery()
        policy.observe(0, true)
        repeat(20) { assertFalse(policy.confirm(20_000L + it * 30_000, false)) }
    }

    @Test fun interruptedBufferingOrPlayingReceiverClearsPendingConfirmation() {
        val policy = IdlePlaybackRecovery()
        policy.observe(0, true)
        assertFalse(policy.confirm(20_000, true))
        policy.observe(21_000, false)
        assertFalse(policy.shouldCheck(25_000))
        policy.observe(26_000, true)
        assertFalse(policy.shouldCheck(45_999))
        assertFalse(policy.confirm(46_000, true))
        assertTrue(policy.confirm(51_000, true))
    }

    @Test fun failedServerReadIsNotEvidenceAndHasBackoff() {
        val policy = IdlePlaybackRecovery()
        policy.observe(0, true)
        assertFalse(policy.confirm(20_000, true))
        policy.probeFailed(25_000)
        assertFalse(policy.shouldCheck(39_999))
        assertFalse(policy.confirm(40_000, true))
        assertTrue(policy.confirm(45_000, true))
    }

    @Test fun pausesClearPreviouslyAffirmativeServerRead() {
        val policy = IdlePlaybackRecovery()
        policy.observe(0, true)
        assertFalse(policy.confirm(20_000, true))
        assertFalse(policy.confirm(25_000, false))
        assertFalse(policy.shouldCheck(54_999))
        assertFalse(policy.confirm(55_000, true))
        assertTrue(policy.confirm(60_000, true))
    }

    @Test fun repeatedRecoveryIsLimitedToTwoAttemptsInFiveMinutes() {
        val policy = IdlePlaybackRecovery()
        policy.observe(0, true)
        assertFalse(policy.confirm(20_000, true))
        assertTrue(policy.confirm(25_000, true))
        assertFalse(policy.shouldCheck(84_999))
        assertFalse(policy.confirm(85_000, true))
        assertTrue(policy.confirm(90_000, true))
        assertFalse(policy.confirm(150_000, true))
        assertFalse(policy.confirm(155_000, true))
        assertFalse(policy.shouldCheck(324_999))
        assertFalse(policy.confirm(325_000, true))
        assertTrue(policy.confirm(330_000, true))
    }
}
