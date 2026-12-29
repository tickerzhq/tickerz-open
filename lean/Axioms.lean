/- Prints the axioms each theorem rests on. CI fails if any of them is sorryAx (an unfinished proof). -/
import Recount
import Mirror
import Seal
import Settle

#print axioms Recount.countPaged_sound
#print axioms Recount.countPaged_complete
#print axioms Recount.countPaged_correct
#print axioms Recount.wholePages_refines
#print axioms Recount.wholePages_passed_start
#print axioms Recount.countWhole_sound
#print axioms Recount.cosign_iff
#print axioms Recount.late_never_disputes
#print axioms Recount.in_time_other_count_disputes
#print axioms Recount.late_iff
#print axioms Recount.cosigned_value_is_count
#print axioms Recount.cosigned_whole_value_is_count
#print axioms Mirror.record_grows
#print axioms Mirror.changed_first_print_fails
#print axioms Mirror.missing_period_fails
#print axioms Mirror.empty_download_fails
#print axioms Seal.firstPrint_sound
#print axioms Seal.firstPrint_earliest
#print axioms Seal.later_seals_keep_first_print
#print axioms Seal.verdict_binds
#print axioms Recount.wholePages_complete
#print axioms Recount.countWhole_complete
#print axioms Mirror.noDup_iff
#print axioms Mirror.aged_out_is_ok
#print axioms Mirror.first_file_is_written
#print axioms Seal.keyOf_iff
#print axioms Seal.firstIn_row
#print axioms Seal.firstIn_some
#print axioms Seal.firstPrint_is_its_row
#print axioms Seal.isDigit_iff
#print axioms Seal.isDay_iff
#print axioms Seal.verdict_iff
#print axioms Settle.one_final
#print axioms Settle.step_ok
#print axioms Settle.paid_never_changes
#print axioms Settle.always_answered
#print axioms Settle.kept_came
#print axioms Settle.paid_means
#print axioms Settle.Cases.yes_once_the_day_is_over
#print axioms Settle.Cases.open_until_then
#print axioms Settle.Cases.a_final_report_can_come_first
#print axioms Settle.Cases.its_recount_can_come_later
#print axioms Settle.Cases.no_recount_is_void
#print axioms Settle.Cases.a_correction_in_time_is_void
#print axioms Settle.Cases.a_correction_of_another_report_changes_nothing
#print axioms Settle.Cases.a_correction_of_nothing_is_not_kept
#print axioms Settle.Cases.a_corrected_provisional_number_is_void
#print axioms Settle.Cases.a_final_report_is_signed_after_the_provisional_one
