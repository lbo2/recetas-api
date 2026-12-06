import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DEFAULT_OWNER_ID } from '../../common/constants.js';
import { MealType, SyncStatus, TaskStatus } from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { BoardTaskDto } from '../meal-plans/dto/week-board.dto.js';
import { MealPlansService } from '../meal-plans/meal-plans.service.js';
import { GoogleCalendarService } from '../google-calendar/google-calendar.service.js';
import { MealAssignmentsService } from '../meal-assignments/meal-assignments.service.js';
import { PreparationTasksService } from '../preparation-tasks/preparation-tasks.service.js';
import { PreparationTask } from '../preparation-tasks/schemas/preparation-task.schema.js';
import { Recipe } from '../recipes/schemas/recipe.schema.js';
import { MealAssignment } from '../meal-assignments/schemas/meal-assignment.schema.js';
import { DashboardDto, UpcomingMealDto } from './dto/dashboard.dto.js';

/** Receta poblada en una comida proxima. */
interface PopulatedRecipe {
  _id: Types.ObjectId;
  name: string;
  category: string;
  imageUrl?: string | null;
}

/** Cuantas tareas proximas y atrasadas se muestran en el panel. */
const UPCOMING_TASK_LIMIT = 8;
const UPCOMING_MEAL_LIMIT = 6;
const UPCOMING_TASK_DAYS = 7;

/**
 * Arma el panel de inicio.
 *
 * No consulta las colecciones por su cuenta cuando ya existe un servicio que
 * responde la pregunta: reutiliza el tablero semanal para lo de hoy y los
 * servicios de comidas y tareas para lo que viene. Asi la informacion del panel
 * no puede contradecir a la de las otras pantallas.
 */
@Injectable()
export class DashboardService {
  constructor(
    @InjectModel(Recipe.name) private readonly recipeModel: Model<Recipe>,
    @InjectModel(MealAssignment.name)
    private readonly assignmentModel: Model<MealAssignment>,
    @InjectModel(PreparationTask.name)
    private readonly taskModel: Model<PreparationTask>,
    private readonly mealPlans: MealPlansService,
    private readonly assignments: MealAssignmentsService,
    private readonly tasks: PreparationTasksService,
    private readonly googleCalendar: GoogleCalendarService,
    private readonly dateTime: DateTimeService,
  ) {}

  private get ownerId(): Types.ObjectId {
    return new Types.ObjectId(DEFAULT_OWNER_ID);
  }

  async getDashboard(): Promise<DashboardDto> {
    const today = this.dateTime.today();
    const now = this.dateTime.toDate(this.dateTime.now());

    const [board, upcomingMeals, upcomingTasks, overdueTasks, taskCounts, calendarStatus] =
      await Promise.all([
        this.mealPlans.getWeekBoard(today),
        this.assignments.findUpcoming(UPCOMING_MEAL_LIMIT),
        this.tasks.findUpcoming(UPCOMING_TASK_DAYS, UPCOMING_TASK_LIMIT),
        this.tasks.findOverdue(UPCOMING_TASK_LIMIT),
        this.tasks.countByStatus(),
        this.googleCalendar.getStatus(),
      ]);

    const [totalRecipes, activeRecipes, upcomingMealCount, failingMeals, failingTasks] =
      await Promise.all([
        this.recipeModel.countDocuments({ ownerId: this.ownerId }).exec(),
        this.recipeModel.countDocuments({ ownerId: this.ownerId, isActive: true }).exec(),
        this.assignmentModel
          .countDocuments({ ownerId: this.ownerId, startAt: { $gte: now } })
          .exec(),
        this.assignmentModel
          .countDocuments({ ownerId: this.ownerId, syncStatus: SyncStatus.Error })
          .exec(),
        this.taskModel
          .countDocuments({ ownerId: this.ownerId, syncStatus: SyncStatus.Error })
          .exec(),
      ]);

    const todayPlan = board.days.find((day) => day.date === today) ?? {
      date: today,
      weekday: 1,
      isToday: true,
      assignments: [],
      tasks: [],
      pendingTaskCount: 0,
    };

    return {
      today,
      todayPlan,
      upcomingMeals: upcomingMeals.map((assignment) => this.toUpcomingMeal(assignment)),
      upcomingTasks: upcomingTasks.map((task) => this.toBoardTask(task)),
      overdueTasks: overdueTasks.map((task) => this.toBoardTask(task)),
      week: {
        weekStartDate: board.weekStartDate,
        weekEndDate: board.weekEndDate,
        assignmentCount: board.assignmentCount,
        pendingTaskCount: board.pendingTaskCount,
      },
      counts: {
        totalRecipes,
        activeRecipes,
        pendingTasks: taskCounts[TaskStatus.Pending],
        completedTasks: taskCounts[TaskStatus.Completed],
        upcomingMeals: upcomingMealCount,
      },
      calendar: {
        configured: calendarStatus.configured,
        status: calendarStatus.status,
        calendarSummary: calendarStatus.calendarSummary ?? null,
        lastSyncAt: calendarStatus.lastSyncAt ?? null,
        autoSync: calendarStatus.autoSync,
        failing: failingMeals + failingTasks,
      },
    };
  }

  private toUpcomingMeal(assignment: {
    _id: Types.ObjectId;
    date: string;
    mealType: MealType;
    startTime: string;
    startAt: Date;
    recipeId: unknown;
  }): UpcomingMealDto {
    const recipe = assignment.recipeId as unknown as PopulatedRecipe;

    return {
      id: String(assignment._id),
      date: assignment.date,
      mealType: assignment.mealType,
      startTime: assignment.startTime,
      startAt: assignment.startAt,
      recipeId: String(recipe._id),
      recipeName: recipe.name,
      recipeCategory: recipe.category as UpcomingMealDto['recipeCategory'],
      recipeImageUrl: recipe.imageUrl ?? null,
    };
  }

  private toBoardTask(task: {
    _id: Types.ObjectId;
    name: string;
    type: BoardTaskDto['type'];
    status: TaskStatus;
    scheduledDate: string;
    scheduledTime: string;
    mealAssignmentId: Types.ObjectId;
    mealDate: string;
    mealType: MealType;
    recipeName: string;
    syncStatus: SyncStatus;
  }): BoardTaskDto {
    return {
      id: String(task._id),
      name: task.name,
      type: task.type,
      status: task.status,
      scheduledDate: task.scheduledDate,
      scheduledTime: task.scheduledTime,
      mealAssignmentId: String(task.mealAssignmentId),
      mealDate: task.mealDate,
      mealType: task.mealType,
      recipeName: task.recipeName,
      syncStatus: task.syncStatus,
    };
  }
}
