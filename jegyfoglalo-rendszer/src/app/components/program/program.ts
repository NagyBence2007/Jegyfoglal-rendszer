import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Screening } from '../../models/public-booking';

@Component({
  selector: 'app-program',
  templateUrl: './program.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgramComponent {
  readonly screenings = input<Screening[]>([]);
  readonly selectedScreeningId = input<number | null>(null);
  readonly selectedScreeningChange = output<number>();

  protected readonly programs = computed(() => {
    const programs = new Map<number, { movie: Screening; showings: Screening[] }>();
    for (const screening of this.screenings()) {
      const program = programs.get(screening.movieId);
      if (program) {
        program.showings.push(screening);
      } else {
        programs.set(screening.movieId, { movie: screening, showings: [screening] });
      }
    }

    return Array.from(programs.values());
  });

  protected formatDateTime(value: string): string {
    return new Date(value).toLocaleString('hu-HU', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }
}
