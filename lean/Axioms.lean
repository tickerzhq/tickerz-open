/- Prints the axioms each theorem rests on. CI fails if any of them is sorryAx (an unfinished proof). -/
import Recount
import Mirror
import Seal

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
