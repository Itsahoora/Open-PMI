import React from 'react';
import { cn } from '../../utils/cn';
import { useI18n } from '../../i18n';

interface Column<T> {
  key: string;
  header: string;
  render?: (row: T, index: number) => React.ReactNode;
  className?: string;
}

interface TableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyExtractor: (row: T) => string;
  className?: string;
  emptyMessage?: string;
  striped?: boolean;
  hoverable?: boolean;
}

export function Table<T>({ 
  columns, 
  data, 
  keyExtractor, 
  className,
  emptyMessage,
  striped = true,
  hoverable = true,
}: TableProps<T>) {
  const { t } = useI18n();

  return (
    <div className={cn('table-container', className)}>
      {data.length === 0 ? (
        <div className="p-8 text-center text-theme-text-muted">
          {emptyMessage ?? t('ui.noData')}
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} className={cn(column.className)}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((row, rowIndex) => (
              <tr 
                key={keyExtractor(row)} 
                className={cn(
                  striped && rowIndex % 2 === 1 && 'bg-theme-bg-tertiary/50 fluent:bg-theme-bg-tertiary',
                  hoverable && 'retro-theme:hover:bg-theme-accent-dim/50 fluent-theme:hover:bg-theme-bg-tertiary'
                )}
              >
                {columns.map((column) => (
                  <td key={column.key} className={cn(column.className)}>
                    {column.render ? column.render(row, rowIndex) : String((row as any)[column.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}