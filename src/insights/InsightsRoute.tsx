import { useMemo } from 'react';
import type { Subject } from '../demoSubjects';
import type { ReviewEvent } from '../reviewLog';
import type { EffectiveMotion } from '../settings';
import { Button, PageHeader } from '../ui';
import { buildDefaultCatalog, computeInsights, type RangeKey, type SubjectFilter } from './aggregate';
import { InsightDetailPage, isValidChartId } from './InsightDetailPage';
import { InsightsView } from './InsightsView';

export function InsightsRoute({
  chartId,
  log,
  subjects,
  retention,
  range,
  subjectId,
  motion,
  onRangeChange,
  onSubjectChange,
}: {
  chartId?: string;
  log: readonly ReviewEvent[];
  subjects: Subject[];
  retention: number;
  range: RangeKey;
  subjectId: SubjectFilter;
  motion: EffectiveMotion;
  onRangeChange: (next: RangeKey) => void;
  onSubjectChange: (next: SubjectFilter) => void;
}) {
  const insightsCatalog = useMemo(() => buildDefaultCatalog(subjects), [subjects]);
  const catalogIds = useMemo(() => new Set(insightsCatalog.map((c) => c.cardId)), [insightsCatalog]);
  const insightsData = useMemo(
    () =>
      computeInsights(
        log.filter((e) => catalogIds.has(e.cardId)),
        insightsCatalog,
        {
          range,
          subjectId,
          targetRetention: retention,
        },
        subjects,
      ),
    [log, catalogIds, insightsCatalog, range, subjectId, retention, subjects],
  );

  if (!chartId) {
    return (
      <div className="section-stack">
        <PageHeader backHref="#/progress" backLabel="Progress" title="More stats" />
        <InsightsView
          data={insightsData}
          range={range}
          subjectId={subjectId}
          motion={motion}
          onRangeChange={onRangeChange}
          onSubjectChange={onSubjectChange}
        />
      </div>
    );
  }

  if (isValidChartId(chartId)) {
    return (
      <InsightDetailPage
        chartId={chartId}
        data={insightsData}
        range={range}
        subjectId={subjectId}
        motion={motion}
        onRangeChange={onRangeChange}
        onSubjectChange={onSubjectChange}
      />
    );
  }

  return (
    <div className="section-stack">
      <PageHeader
        backHref="#/progress"
        backLabel="Progress"
        title="Page not found"
        subtitle="This chart isn’t available."
      />
      <div className="not-found-actions">
        <Button variant="primary" href="#/progress">
          Back to Progress
        </Button>
        <Button variant="secondary" href="#/">
          Go to Today
        </Button>
      </div>
    </div>
  );
}
