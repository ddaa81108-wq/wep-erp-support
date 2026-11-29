import type { CollectionAssignment, CollectionsDashboard } from '../../api.ts';
import { collectionStage } from './collectionStages.ts';
import { uiText } from '../../i18n/language.ts';
import { useCockpitAppearance } from '../../components/useCockpitAppearance.ts';
import { assignmentTone } from '../../sections/collections/useCollectionsDashboard.ts';
import { CollectionCardAmounts } from '../../sections/collections/CollectionCardAmounts.tsx';
import { CollectionAssignmentHistory } from './CollectionAssignmentHistory.tsx';

type Props = {
  assignments: CollectionAssignment[];
  data: CollectionsDashboard;
  blocked: boolean;
  run: (id: string, action: () => Promise<unknown>) => Promise<boolean>;
};

function AssignmentCard({
  assignment,
  data,
  blocked,
  run,
}: Omit<Props, 'assignments'> & { assignment: CollectionAssignment }) {
  return (
    <article className={'admin-customer-collection-card board-assignment ' + assignmentTone(assignment)}>
      <header>
        <div>
          <strong>{assignment.customerName}</strong>
          <span>{assignment.assigneeName}</span>
        </div>
      </header>
      <CollectionCardAmounts assignment={assignment} />
      <div className="board-assignment-state">
        <span>
          {assignment.latestStatus === 'rejected' && !assignment.hasPending
            ? uiText('رُفضت العملية — التوجيه مستمر')
            : assignment.hasPending
              ? uiText('يحتاج مراجعة')
              : assignment.cashOutstandingCount
                ? uiText('نقدية لم تُسلّم')
                : assignment.latestCashReceivedAt
                  ? uiText('تم تسليم النقدية')
                  : uiText('جاهز للمتابعة')}
        </span>
        {assignment.cashOutstandingCount > 0 && (
          <b>{uiText('{0} استلام', [assignment.cashOutstandingCount])}</b>
        )}
      </div>
      <CollectionAssignmentHistory assignment={assignment} revision={data} busy={blocked} run={run} />
    </article>
  );
}

export function CollectionAssignments(props: Props) {
  const cockpit = useCockpitAppearance();
  const render = (assignment: CollectionAssignment) => (
    <AssignmentCard
      key={assignment.id}
      assignment={assignment}
      data={props.data}
      blocked={props.blocked}
      run={props.run}
    />
  );
  if (!cockpit) return <div className="board-assignment-grid">{props.assignments.map(render)}</div>;
  const titles = ['بانتظار التحصيل', 'بانتظار المراجعة', 'نقدية لم تُسلّم', 'تم تسليم النقدية'];
  return (
    <div className="collection-stage-board" aria-label={uiText('مراحل كروت التوجيه')}>
      {titles.map((title, stage) => {
        const items = props.assignments.filter((assignment) => collectionStage(assignment) === stage);
        return (
          <section className="collection-stage" data-stage={stage} key={stage} aria-label={uiText(title)}>
            <header className="collection-stage-heading">
              <h3>{uiText(title)}</h3>
              <b>{items.length}</b>
            </header>
            <div className="collection-stage-cards">{items.map(render)}</div>
            {!items.length && <p className="collection-stage-empty">{uiText('لا توجد كروت')}</p>}
          </section>
        );
      })}
    </div>
  );
}
